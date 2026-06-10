const STORAGE_KEY = "karaoke-deck-state";
const COMMAND_KEY = "karaoke-deck-command";
const PRESENCE_KEY = "karaoke-deck-presence";
const CHANNEL_NAME = "karaoke-deck";
const PRESENCE_INTERVAL_MS = 2000;
const PRESENCE_STALE_MS = 6000;

const PLAYER_STATES = {
    IDLE: "idle",
    PLAYING: "playing",
    PAUSED: "paused"
};

const SONG_STATUSES = {
    QUEUED: "queued",
    FINISHED: "finished",
    SKIPPED: "skipped"
};

const SFX_FILES = {
    applause: "sfx/applause.mp3",
    whoops: "sfx/whoops.mp3",
    storm: "sfx/storm.mp3"
};

const DEFAULT_STATE = {
    queue: [],
    currentIndex: -1,
    volume: 80,
    showStageOverlay: true,
    playerState: PLAYER_STATES.IDLE,
    updatedAt: 0
};

const elements = {};
const sfxAudio = {};
const channel = "BroadcastChannel" in window ? new BroadcastChannel(CHANNEL_NAME) : null;

let appState = readState();
let role = getRole();
let player = null;
let playerReady = false;
let loadedVideoId = null;
let draggedId = null;
let lastCommandId = null;
let lastKeyboardPlayState = PLAYER_STATES.IDLE;
let wakeLock = null;
let undoSnapshot = null;
let presenceTimer = null;
let presenceCheckTimer = null;
let editingSongId = null;

for (const [name, src] of Object.entries(SFX_FILES)) {
    const audio = new Audio(src);
    audio.preload = "auto";
    sfxAudio[name] = audio;
}

document.addEventListener("DOMContentLoaded", init);

window.onYouTubeIframeAPIReady = () => {
    if (role !== "stage") return;

    player = new YT.Player("player", {
        host: "https://www.youtube-nocookie.com",
        playerVars: {
            autoplay: 0,
            controls: 1,
            modestbranding: 1,
            rel: 0
        },
        events: {
            onReady: () => {
                playerReady = true;
                player.setVolume(appState.volume);
                syncStagePlayer();
            },
            onStateChange: event => {
                if (event.data === YT.PlayerState.ENDED) advanceSong(1, true);
                if (event.data === YT.PlayerState.PLAYING) updateState({ playerState: PLAYER_STATES.PLAYING });
                if (event.data === YT.PlayerState.PAUSED) updateState({ playerState: PLAYER_STATES.PAUSED });
            },
            onError: handlePlayerError
        }
    });
};

function init() {
    bindElements();
    applyRole();
    bindEvents();
    render();
    persistState(appState, false);
    registerServiceWorker();

    window.addEventListener("storage", event => {
        if (event.key === STORAGE_KEY && event.newValue) {
            receiveState(JSON.parse(event.newValue));
        }

        if (event.key === COMMAND_KEY && event.newValue) {
            receiveCommand(JSON.parse(event.newValue));
        }

        if (event.key === PRESENCE_KEY && event.newValue) {
            receivePresence(JSON.parse(event.newValue));
        }
    });

    if (channel) {
        channel.addEventListener("message", event => {
            if (event.data?.type === "state") receiveState(event.data.state);
            if (event.data?.type === "command") receiveCommand(event.data.command);
            if (event.data?.type === "presence") receivePresence(event.data.presence);
        });
    }
}

function bindElements() {
    const ids = [
        "app",
        "lobby-now",
        "lobby-queue",
        "stage-idle",
        "stage-idle-title",
        "stage-idle-subtitle",
        "stage-overlay",
        "stage-player-error",
        "stage-player-error-title",
        "stage-player-error-message",
        "stage-player-error-link",
        "stage-now",
        "stage-next",
        "controller-now",
        "controller-next",
        "stage-presence",
        "stage-presence-text",
        "song-form",
        "song-form-title",
        "song-submit",
        "cancel-edit",
        "bulk-input",
        "bulk-add",
        "bulk-clear",
        "bulk-error",
        "toggle-stage-overlay",
        "singer-input",
        "title-input",
        "video-input",
        "form-error",
        "volume-input",
        "volume-output",
        "clear-finished",
        "copy-stage-link",
        "copy-controller-link",
        "copy-queue",
        "export-queue",
        "import-queue",
        "ops-status",
        "undo-change",
        "reset-queue",
        "queue-count",
        "queue-search",
        "queue-list",
        "empty-queue"
    ];

    ids.forEach(id => {
        elements[toCamelCase(id)] = document.getElementById(id);
    });
}

function bindEvents() {
    if (elements.songForm) {
        elements.songForm.addEventListener("submit", event => {
            event.preventDefault();
            addSongFromForm();
        });
    }

    document.querySelectorAll("[data-command]").forEach(button => {
        button.addEventListener("click", () => sendCommand(button.dataset.command));
    });

    document.querySelectorAll("[data-sfx]").forEach(button => {
        button.addEventListener("click", () => sendCommand("sfx", { name: button.dataset.sfx }));
    });

    elements.volumeInput?.addEventListener("input", event => {
        const volume = Number(event.target.value);
        updateState({ volume });
        sendCommand("volume", { volume });
    });

    elements.clearFinished?.addEventListener("click", clearFinished);
    elements.toggleStageOverlay?.addEventListener("click", toggleStageOverlay);
    elements.copyStageLink?.addEventListener("click", () => copyRoleLink("stage"));
    elements.copyControllerLink?.addEventListener("click", () => copyRoleLink("controller"));
    elements.copyQueue?.addEventListener("click", copyQueueText);
    elements.exportQueue?.addEventListener("click", exportQueue);
    elements.importQueue?.addEventListener("change", importQueue);
    elements.undoChange?.addEventListener("click", undoLastChange);
    elements.cancelEdit?.addEventListener("click", cancelEditSong);
    elements.bulkAdd?.addEventListener("click", addBulkSongs);
    elements.bulkClear?.addEventListener("click", clearBulkInput);
    elements.resetQueue?.addEventListener("click", resetQueue);
    elements.queueSearch?.addEventListener("input", renderQueue);
    document.addEventListener("keydown", handleKeyboardShortcut);
    document.addEventListener("visibilitychange", () => {
        if (role === "stage" && document.visibilityState === "visible") requestStageWakeLock();
    });
}

function applyRole() {
    elements.app.dataset.role = role;

    if (role === "stage") {
        document.title = "Stage - Karaoke Deck";
        const fullscreenRequest = document.documentElement.requestFullscreen?.();
        fullscreenRequest?.catch(() => {});
        requestStageWakeLock();
        startStagePresence();
    }

    if (role === "controller") {
        document.title = "Controller - Karaoke Deck";
        startPresenceChecks();
    }
}

function getRole() {
    const params = new URLSearchParams(window.location.search);
    const requestedRole = params.get("role");
    if (requestedRole === "stage" || requestedRole === "controller") return requestedRole;
    return "lobby";
}

function readState() {
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
        if (!saved || !Array.isArray(saved.queue)) return { ...DEFAULT_STATE };
        return sanitizeState({ ...DEFAULT_STATE, ...saved });
    } catch {
        return { ...DEFAULT_STATE };
    }
}

function sanitizeState(state) {
    const queue = state.queue
        .filter(song => song && song.videoId && song.singer)
        .map(song => ({
            id: String(song.id || createId()),
            singer: String(song.singer).trim(),
            title: String(song.title || "").trim(),
            videoId: String(song.videoId).trim(),
            status: Object.values(SONG_STATUSES).includes(song.status) ? song.status : SONG_STATUSES.QUEUED,
            addedAt: Number(song.addedAt || Date.now())
        }));

    let currentIndex = Number(state.currentIndex);
    if (!Number.isInteger(currentIndex) || currentIndex >= queue.length) currentIndex = queue.length ? 0 : -1;
    if (currentIndex < -1) currentIndex = -1;
    if (currentIndex >= 0 && queue[currentIndex]?.status === SONG_STATUSES.SKIPPED) {
        currentIndex = findPlayableIndex(queue, currentIndex, 1);
    }

    return {
        queue,
        currentIndex,
        volume: clamp(Number(state.volume), 0, 100, DEFAULT_STATE.volume),
        showStageOverlay: state.showStageOverlay !== false,
        playerState: Object.values(PLAYER_STATES).includes(state.playerState) ? state.playerState : PLAYER_STATES.IDLE,
        updatedAt: Number(state.updatedAt || Date.now())
    };
}

function updateState(patch) {
    persistState(sanitizeState({ ...appState, ...patch, updatedAt: Date.now() }));
}

function persistState(nextState, broadcast = true) {
    appState = sanitizeState(nextState);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));

    if (broadcast && channel) {
        channel.postMessage({ type: "state", state: appState });
    }

    render();
}

function receiveState(nextState) {
    const cleanState = sanitizeState(nextState);
    if (cleanState.updatedAt < appState.updatedAt) return;
    appState = cleanState;
    render();
    if (role === "stage") syncStagePlayer();
}

function sendCommand(action, payload = {}) {
    const command = {
        id: createId(),
        action,
        payload,
        createdAt: Date.now()
    };

    localStorage.setItem(COMMAND_KEY, JSON.stringify(command));
    if (channel) channel.postMessage({ type: "command", command });
    receiveCommand(command);
}

function handleKeyboardShortcut(event) {
    if (role !== "controller" || event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;

    if (event.key === "/") {
        event.preventDefault();
        focusQueueSearch();
        return;
    }

    if (event.key === "Escape") {
        event.preventDefault();
        handleEscapeShortcut();
        return;
    }

    const shortcuts = {
        ArrowLeft: () => sendCommand("previous"),
        ArrowRight: () => sendCommand("next"),
        p: () => sendCommand("pause"),
        P: () => sendCommand("pause"),
        r: () => sendCommand("restart"),
        R: () => sendCommand("restart"),
        "1": () => sendCommand("sfx", { name: "applause" }),
        "2": () => sendCommand("sfx", { name: "whoops" }),
        "3": () => sendCommand("sfx", { name: "storm" })
    };

    if (event.code === "Space") {
        event.preventDefault();
        togglePlayback();
        return;
    }

    const action = shortcuts[event.key];
    if (!action) return;
    event.preventDefault();
    action();
}

function togglePlayback() {
    const nextAction = lastKeyboardPlayState === PLAYER_STATES.PLAYING ? "pause" : "play";
    lastKeyboardPlayState = nextAction === "play" ? PLAYER_STATES.PLAYING : PLAYER_STATES.PAUSED;
    sendCommand(nextAction);
}

function focusQueueSearch() {
    elements.queueSearch?.focus();
}

function handleEscapeShortcut() {
    if (editingSongId) {
        cancelEditSong();
        setStatus("Edit cancelled.");
        return;
    }

    if (elements.queueSearch?.value) {
        elements.queueSearch.value = "";
        renderQueue();
        setStatus("Search cleared.");
    }
}

function receiveCommand(command) {
    if (!command || command.id === lastCommandId) return;
    lastCommandId = command.id;

    if (role !== "stage") return;

    if (command.action === "next") {
        advanceSong(1, true);
        return;
    }

    if (command.action === "previous") {
        advanceSong(-1, true);
        return;
    }

    if (command.action === "play") safePlayerCall("playVideo");
    if (command.action === "pause") safePlayerCall("pauseVideo");
    if (command.action === "restart") restartCurrentSong();
    if (command.action === "volume") setPlayerVolume(command.payload.volume);
    if (command.action === "sfx") playSfx(command.payload.name);
}

function startStagePresence() {
    sendPresence();
    presenceTimer = setInterval(sendPresence, PRESENCE_INTERVAL_MS);
    window.addEventListener("pagehide", () => {
        if (presenceTimer) clearInterval(presenceTimer);
    });
}

function sendPresence() {
    const presence = {
        role: "stage",
        updatedAt: Date.now()
    };
    localStorage.setItem(PRESENCE_KEY, JSON.stringify(presence));
    if (channel) channel.postMessage({ type: "presence", presence });
}

function startPresenceChecks() {
    updateStagePresence(readPresence());
    presenceCheckTimer = setInterval(() => updateStagePresence(readPresence()), PRESENCE_INTERVAL_MS);
    window.addEventListener("pagehide", () => {
        if (presenceCheckTimer) clearInterval(presenceCheckTimer);
    });
}

function readPresence() {
    try {
        return JSON.parse(localStorage.getItem(PRESENCE_KEY));
    } catch {
        return null;
    }
}

function receivePresence(presence) {
    if (role !== "controller") return;
    updateStagePresence(presence);
}

function updateStagePresence(presence) {
    const isConnected = Boolean(presence?.updatedAt && Date.now() - presence.updatedAt <= PRESENCE_STALE_MS);
    elements.stagePresence?.classList.toggle("is-connected", isConnected);
    setText(elements.stagePresenceText, isConnected ? "Stage connected" : "Stage not connected");
}

function addSongFromForm() {
    const singer = elements.singerInput.value.trim();
    const title = elements.titleInput.value.trim();
    const videoId = parseYoutubeId(elements.videoInput.value.trim());

    elements.formError.textContent = "";

    if (!singer) {
        elements.formError.textContent = "Add a singer name.";
        elements.singerInput.focus();
        return;
    }

    if (!videoId) {
        elements.formError.textContent = "Paste a valid YouTube URL or video ID.";
        elements.videoInput.focus();
        return;
    }

    if (editingSongId) {
        saveEditedSong({ singer, title, videoId });
        return;
    }

    const queue = [
        ...appState.queue,
        {
            id: createId(),
            singer,
            title,
            videoId,
            status: SONG_STATUSES.QUEUED,
            addedAt: Date.now()
        }
    ];

    updateState({
        queue,
        currentIndex: appState.currentIndex === -1 ? 0 : appState.currentIndex
    });

    elements.songForm.reset();
    elements.singerInput.focus();
}

function addBulkSongs() {
    const rawText = elements.bulkInput?.value.trim() || "";
    setText(elements.bulkError, "");

    if (!rawText) {
        setText(elements.bulkError, "Paste at least one queue line.");
        return;
    }

    const parsed = parseBulkSongs(rawText);
    if (parsed.errors.length) {
        setText(elements.bulkError, parsed.errors.join(" "));
        return;
    }

    updateState({
        queue: [...appState.queue, ...parsed.songs],
        currentIndex: appState.currentIndex === -1 ? appState.queue.length : appState.currentIndex
    });

    elements.bulkInput.value = "";
    setStatus(`Added ${parsed.songs.length} ${parsed.songs.length === 1 ? "song" : "songs"}.`);
}

function clearBulkInput() {
    if (elements.bulkInput) elements.bulkInput.value = "";
    setText(elements.bulkError, "");
}

function toggleStageOverlay() {
    updateState({ showStageOverlay: !appState.showStageOverlay });
    setStatus(appState.showStageOverlay ? "Stage overlay shown." : "Stage overlay hidden.");
}

function parseBulkSongs(rawText) {
    const songs = [];
    const errors = [];

    rawText.split(/\r?\n/)
        .map(line => line.trim())
        .filter(Boolean)
        .forEach((line, index) => {
            const parts = line.split("|").map(part => part.trim());
            const lineNumber = index + 1;

            if (parts.length < 2 || parts.length > 3) {
                errors.push(`Line ${lineNumber} needs singer, optional title, and YouTube URL or ID separated by |.`);
                return;
            }

            const [singer, maybeTitle, maybeVideo] = parts;
            const title = parts.length === 3 ? maybeTitle : "";
            const videoValue = parts.length === 3 ? maybeVideo : maybeTitle;
            const videoId = parseYoutubeId(videoValue);

            if (!singer || !videoId) {
                errors.push(`Line ${lineNumber} has an invalid singer or YouTube value.`);
                return;
            }

            songs.push({
                id: createId(),
                singer,
                title,
                videoId,
                status: SONG_STATUSES.QUEUED,
                addedAt: Date.now() + index
            });
        });

    return { songs, errors };
}

function saveEditedSong(updates) {
    const song = appState.queue.find(item => item.id === editingSongId);
    if (!song) {
        cancelEditSong();
        return;
    }

    captureUndo(`Edited ${formatSong(song)}.`);
    updateState({
        queue: appState.queue.map(item => item.id === editingSongId ? { ...item, ...updates } : item)
    });
    setStatus(`Updated ${updates.title ? `${updates.singer} - ${updates.title}` : updates.singer}.`);
    cancelEditSong(false);
}

function beginEditSong(index) {
    const song = appState.queue[index];
    if (!song) return;

    editingSongId = song.id;
    elements.singerInput.value = song.singer;
    elements.titleInput.value = song.title;
    elements.videoInput.value = song.videoId;
    elements.formError.textContent = "";
    setEditMode(true);
    elements.singerInput.focus();
}

function cancelEditSong(resetForm = true) {
    editingSongId = null;
    elements.formError.textContent = "";
    if (resetForm) elements.songForm.reset();
    setEditMode(false);
}

function setEditMode(isEditing) {
    setText(elements.songFormTitle, isEditing ? "Edit singer" : "Add singer");
    setText(elements.songSubmit, isEditing ? "Save Changes" : "Add to Queue");
    if (elements.cancelEdit) elements.cancelEdit.hidden = !isEditing;
}

function playNow(index) {
    if (!appState.queue[index]) return;
    updateState({
        currentIndex: index,
        playerState: PLAYER_STATES.PLAYING,
        queue: appState.queue.map((song, itemIndex) => (
            itemIndex === index ? { ...song, status: SONG_STATUSES.QUEUED } : song
        ))
    });
    sendCommand("play");
}

function advanceSong(direction, shouldControlPlayer) {
    if (!appState.queue.length) return;

    const currentSong = appState.queue[appState.currentIndex];
    const queue = appState.queue.map(song => {
        if (direction > 0 && currentSong && song.id === currentSong.id) return { ...song, status: SONG_STATUSES.FINISHED };
        return song;
    });
    let nextIndex = findPlayableIndex(queue, appState.currentIndex, direction);
    if (direction < 0 && nextIndex === -1 && isPlayableSong(queue[appState.currentIndex])) {
        nextIndex = appState.currentIndex;
    }

    updateState({
        queue,
        currentIndex: nextIndex,
        playerState: nextIndex === -1 ? PLAYER_STATES.IDLE : PLAYER_STATES.PLAYING
    });

    if (shouldControlPlayer) {
        syncStagePlayer(true);
    }
}

function removeSong(index) {
    const removed = appState.queue[index];
    if (!removed) return;
    captureUndo(`Removed ${formatSong(removed)}.`);
    if (editingSongId === removed.id) cancelEditSong();

    const queue = appState.queue.filter((_, itemIndex) => itemIndex !== index);
    let currentIndex = appState.currentIndex;

    if (!queue.length) currentIndex = -1;
    else if (index < appState.currentIndex) currentIndex -= 1;
    else if (index === appState.currentIndex) currentIndex = findPlayableIndex(queue, index - 1, 1);

    updateState({ queue, currentIndex });
}

function moveSong(fromIndex, toIndex) {
    if (fromIndex === toIndex || !appState.queue[fromIndex] || !appState.queue[toIndex]) return;

    const queue = [...appState.queue];
    const [song] = queue.splice(fromIndex, 1);
    queue.splice(toIndex, 0, song);

    const activeId = appState.queue[appState.currentIndex]?.id;
    updateState({
        queue,
        currentIndex: activeId ? queue.findIndex(item => item.id === activeId) : -1
    });
}

function toggleSkipSong(index) {
    const song = appState.queue[index];
    if (!song) return;

    const isSkipped = song.status === SONG_STATUSES.SKIPPED;
    captureUndo(`${isSkipped ? "Returned" : "Skipped"} ${formatSong(song)}.`);

    const queue = appState.queue.map((item, itemIndex) => {
        if (itemIndex !== index) return item;
        return { ...item, status: isSkipped ? SONG_STATUSES.QUEUED : SONG_STATUSES.SKIPPED };
    });

    let currentIndex = appState.currentIndex;
    let playerState = appState.playerState;
    if (!isSkipped && index === appState.currentIndex) {
        currentIndex = findPlayableIndex(queue, index, 1);
        playerState = currentIndex === -1 ? PLAYER_STATES.IDLE : PLAYER_STATES.PLAYING;
    }

    updateState({ queue, currentIndex, playerState });
    setStatus(`${isSkipped ? "Returned" : "Skipped"} ${formatSong(song)}.`);
}

function clearFinished() {
    const activeId = appState.queue[appState.currentIndex]?.id;
    const finishedCount = appState.queue.filter(song => song.status === SONG_STATUSES.FINISHED && song.id !== activeId).length;
    if (!finishedCount) {
        setStatus("No finished songs to clear.");
        return;
    }
    captureUndo(`Cleared ${finishedCount} finished ${finishedCount === 1 ? "song" : "songs"}.`);
    const queue = appState.queue.filter(song => song.status !== SONG_STATUSES.FINISHED || song.id === activeId);
    updateState({
        queue,
        currentIndex: activeId ? queue.findIndex(song => song.id === activeId) : findPlayableIndex(queue, -1, 1)
    });
}

function copyRoleLink(targetRole) {
    const url = new URL(window.location.href);
    url.search = "";
    url.searchParams.set("role", targetRole);

    copyText(url.toString())
        .then(() => setStatus(`${capitalize(targetRole)} link copied.`))
        .catch(() => setStatus(`Could not copy ${targetRole} link.`));
}

function exportQueue() {
    const payload = {
        app: "Karaoke Deck",
        version: 1,
        exportedAt: new Date().toISOString(),
        state: appState
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `karaoke-deck-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setStatus("Queue exported.");
}

function copyQueueText() {
    if (!appState.queue.length) {
        setStatus("Queue is empty.");
        return;
    }

    copyText(formatQueueText())
        .then(() => setStatus("Queue copied."))
        .catch(() => setStatus("Could not copy queue."));
}

function formatQueueText() {
    const lines = appState.queue.map((song, index) => {
        const marker = index === appState.currentIndex ? "Now" : `${index + 1}`;
        const status = getSongStatusLabel(song).toLowerCase();
        return `${marker}. ${formatSong(song)} (${status}) - https://youtu.be/${song.videoId}`;
    });

    return `Karaoke Deck Queue\n${lines.join("\n")}`;
}

async function importQueue(event) {
    const [file] = event.target.files;
    event.target.value = "";
    if (!file) return;

    try {
        const payload = JSON.parse(await file.text());
        const importedState = payload.state || payload;
        const nextState = sanitizeState({
            ...DEFAULT_STATE,
            ...importedState,
            playerState: PLAYER_STATES.IDLE,
            updatedAt: Date.now()
        });

        if (!nextState.queue.length) {
            setStatus("Import did not include any valid songs.");
            return;
        }

        captureUndo("Imported queue.");
        cancelEditSong();
        persistState(nextState);
        sendCommand("pause");
        setStatus(`Imported ${nextState.queue.length} songs.`);
    } catch {
        setStatus("Import failed. Choose a Karaoke Deck JSON file.");
    }
}

function resetQueue() {
    if (!confirm("Clear the whole queue?")) return;
    if (!appState.queue.length) {
        setStatus("Queue is already empty.");
        return;
    }
    captureUndo("Reset queue.");
    cancelEditSong();
    updateState({
        queue: [],
        currentIndex: -1,
        playerState: PLAYER_STATES.IDLE
    });
    sendCommand("pause");
}

function syncStagePlayer(autoplay = false) {
    if (!playerReady || !player) return;

    const currentSong = appState.queue[appState.currentIndex];
    setPlayerVolume(appState.volume);

    if (!currentSong) {
        loadedVideoId = null;
        hidePlayerError();
        player.stopVideo();
        return;
    }

    if (loadedVideoId !== currentSong.videoId) {
        loadedVideoId = currentSong.videoId;
        hidePlayerError();
        if (autoplay || appState.playerState === PLAYER_STATES.PLAYING) {
            player.loadVideoById(currentSong.videoId);
        } else {
            player.cueVideoById(currentSong.videoId);
        }
        return;
    }

    if (appState.playerState === PLAYER_STATES.PLAYING) safePlayerCall("playVideo");
    if (appState.playerState === PLAYER_STATES.PAUSED) safePlayerCall("pauseVideo");
}

function handlePlayerError(event) {
    const currentSong = appState.queue[appState.currentIndex];
    const videoId = currentSong?.videoId || loadedVideoId;
    const blockedEmbedCodes = [101, 150];
    const isBlockedEmbed = blockedEmbedCodes.includes(Number(event.data));

    showPlayerError({
        title: isBlockedEmbed ? "This video is blocked from embeds" : "This video cannot play here",
        message: isBlockedEmbed
            ? "The video owner disabled playback on other websites. Open it on YouTube, or swap in an embeddable karaoke video."
            : "YouTube reported a playback problem. Try opening it on YouTube or replacing the queue item.",
        videoId
    });
}

function showPlayerError({ title, message, videoId }) {
    if (!elements.stagePlayerError) return;
    setText(elements.stagePlayerErrorTitle, title);
    setText(elements.stagePlayerErrorMessage, message);
    if (elements.stagePlayerErrorLink) {
        elements.stagePlayerErrorLink.href = videoId ? `https://www.youtube.com/watch?v=${videoId}` : "https://www.youtube.com";
    }
    elements.stagePlayerError.hidden = false;
}

function hidePlayerError() {
    if (elements.stagePlayerError) elements.stagePlayerError.hidden = true;
}

function restartCurrentSong() {
    if (!playerReady || !player || !appState.queue[appState.currentIndex]) return;
    hidePlayerError();
    player.seekTo(0, true);
    player.playVideo();
    broadcastPlayerState(PLAYER_STATES.PLAYING);
}

function broadcastPlayerState(playerState) {
    appState = sanitizeState({ ...appState, playerState, updatedAt: Date.now() });
    localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
    if (channel) channel.postMessage({ type: "state", state: appState });
}

function safePlayerCall(method) {
    if (!playerReady || !player || typeof player[method] !== "function") return;
    player[method]();
}

function setPlayerVolume(volume) {
    if (!playerReady || !player) return;
    player.setVolume(clamp(Number(volume), 0, 100, DEFAULT_STATE.volume));
}

function playSfx(name) {
    const audio = sfxAudio[name];
    if (!audio) return;
    audio.currentTime = 0;
    audio.volume = appState.volume / 100;
    audio.play().catch(() => {});
}

function render() {
    renderNowPlaying();
    renderLobby();
    renderQueue();

    if (elements.volumeInput) {
        elements.volumeInput.value = String(appState.volume);
        elements.volumeOutput.textContent = String(appState.volume);
    }

    if (elements.stageOverlay) {
        elements.stageOverlay.hidden = !appState.showStageOverlay;
    }

    if (elements.toggleStageOverlay) {
        elements.toggleStageOverlay.textContent = appState.showStageOverlay ? "Hide Stage Overlay" : "Show Stage Overlay";
    }

    if (elements.undoChange) {
        elements.undoChange.disabled = !undoSnapshot;
    }

    if (role === "stage") syncStagePlayer();
}

function setStatus(message) {
    setText(elements.opsStatus, message);
}

function captureUndo(message) {
    undoSnapshot = {
        state: cloneState(appState),
        message
    };
    if (elements.undoChange) elements.undoChange.disabled = false;
}

function undoLastChange() {
    if (!undoSnapshot) {
        setStatus("Nothing to undo.");
        return;
    }

    const snapshot = undoSnapshot;
    undoSnapshot = null;
    cancelEditSong();
    persistState({
        ...snapshot.state,
        updatedAt: Date.now()
    });
    sendCommand("pause");
    setStatus(`Undid: ${snapshot.message}`);
}

function renderNowPlaying() {
    const currentSong = appState.queue[appState.currentIndex];
    const nextSong = getNextQueuedSong(appState.currentIndex);
    const currentLabel = currentSong ? formatSong(currentSong) : "Nothing queued";
    const nextLabel = nextSong ? formatSong(nextSong) : "Add singers to the queue";

    setText(elements.stageNow, currentLabel);
    setText(elements.stageNext, nextLabel);
    setText(elements.controllerNow, currentLabel);
    setText(elements.controllerNext, `Next: ${nextLabel}`);
    setText(elements.lobbyNow, currentLabel);

    if (elements.stageIdle) {
        elements.stageIdle.style.display = currentSong ? "none" : "grid";
    }
}

function renderLobby() {
    if (!elements.lobbyQueue) return;
    elements.lobbyQueue.textContent = "";

    appState.queue.slice(0, 5).forEach((song, index) => {
        const item = document.createElement("li");
        const singer = document.createElement("span");
        const position = document.createElement("small");
        singer.textContent = song.singer;
        position.textContent = index === appState.currentIndex ? "Now" : `#${index + 1}`;
        item.append(singer, position);
        elements.lobbyQueue.appendChild(item);
    });
}

function renderQueue() {
    if (!elements.queueList) return;

    elements.queueList.textContent = "";
    const searchTerm = elements.queueSearch?.value.trim().toLowerCase() || "";
    const visibleSongs = appState.queue
        .map((song, index) => ({ song, index }))
        .filter(({ song }) => (
            !searchTerm ||
            formatSong(song).toLowerCase().includes(searchTerm) ||
            song.videoId.toLowerCase().includes(searchTerm) ||
            getSongStatusLabel(song).toLowerCase().includes(searchTerm)
        ));
    const skippedCount = appState.queue.filter(song => song.status === SONG_STATUSES.SKIPPED).length;
    const queueLabel = [
        appState.queue.length === 1 ? "1 song" : `${appState.queue.length} songs`,
        skippedCount ? `${skippedCount} skipped` : ""
    ].filter(Boolean).join(", ");

    setText(elements.queueCount, queueLabel);
    elements.emptyQueue.style.display = appState.queue.length ? "none" : "block";

    visibleSongs.forEach(({ song, index }) => {
        const item = document.createElement("li");
        item.className = "queue-item";
        item.classList.toggle("is-skipped", song.status === SONG_STATUSES.SKIPPED);
        item.draggable = true;
        item.dataset.id = song.id;
        item.setAttribute("aria-current", String(index === appState.currentIndex));

        const copy = document.createElement("div");
        copy.className = "queue-copy";

        const title = document.createElement("strong");
        title.textContent = song.title || "Untitled YouTube song";

        const singer = document.createElement("span");
        singer.textContent = song.singer;

        const meta = document.createElement("small");
        meta.textContent = `${getSongStatusLabel(song)} - ${song.videoId}`;

        copy.append(title, singer, meta);

        const actions = document.createElement("div");
        actions.className = "queue-actions";
        actions.append(
            createQueueButton("Play Now", () => playNow(index)),
            createQueueButton("Edit", () => beginEditSong(index)),
            createQueueButton(song.status === SONG_STATUSES.SKIPPED ? "Unskip" : "Skip", () => toggleSkipSong(index)),
            createQueueButton("Up", () => moveSong(index, index - 1), index === 0),
            createQueueButton("Down", () => moveSong(index, index + 1), index === appState.queue.length - 1),
            createQueueButton("Remove", () => removeSong(index))
        );

        item.addEventListener("dragstart", () => {
            draggedId = song.id;
            item.classList.add("is-dragging");
        });

        item.addEventListener("dragend", () => {
            draggedId = null;
            item.classList.remove("is-dragging");
        });

        item.addEventListener("dragover", event => event.preventDefault());

        item.addEventListener("drop", event => {
            event.preventDefault();
            const fromIndex = appState.queue.findIndex(queueSong => queueSong.id === draggedId);
            const toIndex = appState.queue.findIndex(queueSong => queueSong.id === song.id);
            moveSong(fromIndex, toIndex);
        });

        item.append(copy, actions);
        elements.queueList.appendChild(item);
    });

    if (appState.queue.length && !visibleSongs.length) {
        const item = document.createElement("li");
        item.className = "empty-queue";
        item.style.display = "block";
        item.textContent = "No queue items match that search.";
        elements.queueList.appendChild(item);
    }
}

function createQueueButton(label, onClick, disabled = false) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.disabled = disabled;
    button.addEventListener("click", onClick);
    return button;
}

function parseYoutubeId(value) {
    if (/^[a-zA-Z0-9_-]{11}$/.test(value)) return value;

    try {
        const url = new URL(value);
        if (url.hostname.includes("youtu.be")) return url.pathname.slice(1, 12);
        if (url.searchParams.get("v")) return url.searchParams.get("v").slice(0, 11);
        const embedMatch = url.pathname.match(/\/(?:embed|shorts)\/([a-zA-Z0-9_-]{11})/);
        return embedMatch ? embedMatch[1] : "";
    } catch {
        return "";
    }
}

function formatSong(song) {
    if (!song) return "";
    return song.title ? `${song.singer} - ${song.title}` : song.singer;
}

function getSongStatusLabel(song) {
    if (song.status === SONG_STATUSES.FINISHED) return "Finished";
    if (song.status === SONG_STATUSES.SKIPPED) return "Skipped";
    return "Queued";
}

function isPlayableSong(song, allowFinished = true) {
    if (!song || song.status === SONG_STATUSES.SKIPPED) return false;
    if (!allowFinished && song.status === SONG_STATUSES.FINISHED) return false;
    return true;
}

function findPlayableIndex(queue, fromIndex, direction) {
    const step = direction >= 0 ? 1 : -1;
    for (let index = fromIndex + step; index >= 0 && index < queue.length; index += step) {
        if (isPlayableSong(queue[index], direction < 0)) return index;
    }
    return -1;
}

function getNextQueuedSong(fromIndex) {
    const startIndex = Math.max(fromIndex, -1);
    for (let index = startIndex + 1; index < appState.queue.length; index += 1) {
        if (isPlayableSong(appState.queue[index], false)) return appState.queue[index];
    }
    return null;
}

function setText(element, text) {
    if (element) element.textContent = text;
}

async function copyText(text) {
    if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return;
    }

    const input = document.createElement("input");
    input.value = text;
    document.body.appendChild(input);
    input.select();
    document.execCommand("copy");
    input.remove();
}

function capitalize(value) {
    return value.charAt(0).toUpperCase() + value.slice(1);
}

function isTypingTarget(target) {
    if (!target) return false;
    const tagName = target.tagName;
    return target.isContentEditable || tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT";
}

function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("sw.js").catch(() => {});
}

async function requestStageWakeLock() {
    if (!navigator.wakeLock || wakeLock) return;

    try {
        wakeLock = await navigator.wakeLock.request("screen");
        wakeLock.addEventListener("release", () => {
            wakeLock = null;
        });
    } catch {
        wakeLock = null;
    }
}

function toCamelCase(id) {
    return id.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}

function createId() {
    if (window.crypto?.randomUUID) return window.crypto.randomUUID();
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function cloneState(state) {
    return JSON.parse(JSON.stringify(state));
}

function clamp(value, min, max, fallback) {
    if (!Number.isFinite(value)) return fallback;
    return Math.min(max, Math.max(min, value));
}
