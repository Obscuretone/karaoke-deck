const { test, expect } = require("@playwright/test");

test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.evaluate(() => {
        localStorage.clear();
    });
});

test("controller queue changes sync to the stage", async ({ browser }) => {
    const context = await browser.newContext();
    const stage = await context.newPage();
    const controller = await context.newPage();

    await stage.goto("/?role=stage");
    await controller.goto("/?role=controller");

    await expect(stage.locator("#stage-idle")).toBeVisible();
    await expect(controller.locator("#controller-now")).toHaveText("Nothing queued");

    await controller.locator("#singer-input").fill("Evan");
    await controller.locator("#title-input").fill("Total Eclipse");
    await controller.locator("#video-input").fill("dQw4w9WgXcQ");
    await controller.locator("button", { hasText: "Add to Queue" }).click();

    await expect(controller.locator("#controller-now")).toHaveText("Evan - Total Eclipse");
    await expect(stage.locator("#stage-now")).toHaveText("Evan - Total Eclipse");
    await expect(stage.locator("#stage-idle")).toBeHidden();

    await controller.locator("#singer-input").fill("Alex");
    await controller.locator("#title-input").fill("Power Ballad");
    await controller.locator("#video-input").fill("https://youtu.be/9bZkp7q19f0");
    await controller.locator("button", { hasText: "Add to Queue" }).click();

    await expect(stage.locator("#stage-next")).toHaveText("Alex - Power Ballad");
    await expect(controller.locator(".queue-item")).toHaveCount(2);
    await expect(controller.locator("#queue-count")).toHaveText("2 songs");

    await controller.locator(".queue-item").nth(1).locator("button", { hasText: "Play Now" }).click();
    await expect(stage.locator("#stage-now")).toHaveText("Alex - Power Ballad");
    await expect(controller.locator("#controller-now")).toHaveText("Alex - Power Ballad");

    controller.once("dialog", dialog => dialog.accept());
    await controller.locator("#reset-queue").click();

    await expect(controller.locator("#empty-queue")).toBeVisible();
    await expect(stage.locator("#stage-now")).toHaveText("Nothing queued");
    await expect(stage.locator("#stage-idle")).toBeVisible();

    await context.close();
});

test("invalid YouTube input shows a validation error", async ({ page }) => {
    await page.goto("/?role=controller");

    await page.locator("#singer-input").fill("Sam");
    await page.locator("#video-input").fill("not a video");
    await page.locator("button", { hasText: "Add to Queue" }).click();

    await expect(page.locator("#form-error")).toHaveText("Paste a valid YouTube URL or video ID.");
    await expect(page.locator(".queue-item")).toHaveCount(0);
});

test("controller shows stage connection presence", async ({ browser }) => {
    const context = await browser.newContext();
    const controller = await context.newPage();
    const stage = await context.newPage();

    await controller.goto("/");
    await controller.evaluate(() => localStorage.clear());
    await controller.goto("/?role=controller");
    await expect(controller.locator("#stage-presence-text")).toHaveText("Stage not connected");

    await stage.goto("/?role=stage");
    await expect(controller.locator("#stage-presence-text")).toHaveText("Stage connected");
    await expect(controller.locator("#stage-presence")).toHaveClass(/is-connected/);

    await context.close();
});

test("controller can hide and show the stage overlay", async ({ browser }) => {
    const context = await browser.newContext();
    const stage = await context.newPage();
    const controller = await context.newPage();

    await stage.goto("/?role=stage");
    await controller.goto("/?role=controller");

    await expect(stage.locator("#stage-overlay")).toBeVisible();
    await controller.locator("#toggle-stage-overlay").click();
    await expect(controller.locator("#ops-status")).toHaveText("Stage overlay hidden.");
    await expect(controller.locator("#toggle-stage-overlay")).toHaveText("Show Stage Overlay");
    await expect(stage.locator("#stage-overlay")).toBeHidden();

    await controller.locator("#toggle-stage-overlay").click();
    await expect(controller.locator("#ops-status")).toHaveText("Stage overlay shown.");
    await expect(controller.locator("#toggle-stage-overlay")).toHaveText("Hide Stage Overlay");
    await expect(stage.locator("#stage-overlay")).toBeVisible();

    await context.close();
});

test("operator tools export and import the queue", async ({ page }) => {
    await page.goto("/?role=controller");

    await page.locator("#singer-input").fill("Maya");
    await page.locator("#title-input").fill("Closer");
    await page.locator("#video-input").fill("PT2_F-1esPk");
    await page.locator("button", { hasText: "Add to Queue" }).click();

    const downloadPromise = page.waitForEvent("download");
    await page.locator("#export-queue").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^karaoke-deck-\d{4}-\d{2}-\d{2}\.json$/);
    await expect(page.locator("#ops-status")).toHaveText("Queue exported.");

    page.once("dialog", dialog => dialog.accept());
    await page.locator("#reset-queue").click();
    await expect(page.locator(".queue-item")).toHaveCount(0);

    await page.locator("#import-queue").setInputFiles({
        name: "karaoke-deck.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify({
            state: {
                queue: [
                    { singer: "Nia", title: "Dreams", videoId: "fJ9rUzIMcZQ" },
                    { singer: "Owen", title: "Finale", videoId: "kJQP7kiw5Fk" }
                ],
                currentIndex: 0,
                volume: 65
            }
        }))
    });

    await expect(page.locator("#ops-status")).toHaveText("Imported 2 songs.");
    await expect(page.locator(".queue-item")).toHaveCount(2);
    await expect(page.locator("#controller-now")).toHaveText("Nia - Dreams");
});

test("operator can copy the queue as text", async ({ browser }) => {
    const context = await browser.newContext();
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const page = await context.newPage();

    await page.goto("/?role=controller");
    await page.locator("#singer-input").fill("Casey");
    await page.locator("#title-input").fill("First Light");
    await page.locator("#video-input").fill("dQw4w9WgXcQ");
    await page.locator("button", { hasText: "Add to Queue" }).click();

    await page.locator("#singer-input").fill("Morgan");
    await page.locator("#title-input").fill("Late Night");
    await page.locator("#video-input").fill("9bZkp7q19f0");
    await page.locator("button", { hasText: "Add to Queue" }).click();

    await page.locator("#copy-queue").click();
    await expect(page.locator("#ops-status")).toHaveText("Queue copied.");

    const clipboardText = await page.evaluate(() => navigator.clipboard.readText());
    expect(clipboardText).toContain("Karaoke Deck Queue");
    expect(clipboardText).toContain("Now. Casey - First Light (queued) - https://youtu.be/dQw4w9WgXcQ");
    expect(clipboardText).toContain("2. Morgan - Late Night (queued) - https://youtu.be/9bZkp7q19f0");

    await context.close();
});

test("operator can bulk add queue lines", async ({ page }) => {
    await page.goto("/?role=controller");

    await page.locator("#bulk-input").fill([
        "Rae | Opening Number | dQw4w9WgXcQ",
        "Lee | https://youtu.be/9bZkp7q19f0"
    ].join("\n"));
    await page.locator("#bulk-add").click();

    await expect(page.locator("#ops-status")).toHaveText("Added 2 songs.");
    await expect(page.locator(".queue-item")).toHaveCount(2);
    await expect(page.locator("#controller-now")).toHaveText("Rae - Opening Number");
    await expect(page.locator(".queue-item").nth(1)).toContainText("Lee");
    await expect(page.locator(".queue-item").nth(1)).toContainText("Untitled YouTube song");
});

test("bulk add reports invalid lines", async ({ page }) => {
    await page.goto("/?role=controller");

    await page.locator("#bulk-input").fill("No separators here");
    await page.locator("#bulk-add").click();

    await expect(page.locator("#bulk-error")).toContainText("Line 1 needs singer");
    await expect(page.locator(".queue-item")).toHaveCount(0);
});

test("static app metadata is installable", async ({ page, request }) => {
    const manifestResponse = await request.get("/manifest.webmanifest");
    expect(manifestResponse.ok()).toBeTruthy();
    const manifest = await manifestResponse.json();
    expect(manifest.name).toBe("Karaoke Deck");
    expect(manifest.display).toBe("standalone");

    const workerResponse = await request.get("/sw.js");
    expect(workerResponse.ok()).toBeTruthy();

    await page.goto("/");
    await expect.poll(() => page.evaluate(async () => {
        if (!("serviceWorker" in navigator)) return false;
        const registration = await navigator.serviceWorker.ready;
        return Boolean(registration.active);
    })).toBe(true);
});

test("controller layout fits mobile width", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?role=controller");

    await expect(page.locator("#controller-view")).toBeVisible();
    await expect(page.locator(".ops-panel")).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(() => {
        return document.documentElement.scrollWidth > document.documentElement.clientWidth;
    });
    expect(hasHorizontalOverflow).toBe(false);
});

test("controller keyboard shortcuts send stage commands", async ({ browser }) => {
    const context = await browser.newContext();
    const stage = await context.newPage();
    const controller = await context.newPage();

    await stage.goto("/?role=stage");
    await controller.goto("/?role=controller");

    await controller.locator("#singer-input").fill("Lena");
    await controller.locator("#title-input").fill("First Song");
    await controller.locator("#video-input").fill("dQw4w9WgXcQ");
    await controller.locator("button", { hasText: "Add to Queue" }).click();

    await controller.locator("#singer-input").fill("Kai");
    await controller.locator("#title-input").fill("Second Song");
    await controller.locator("#video-input").fill("9bZkp7q19f0");
    await controller.locator("button", { hasText: "Add to Queue" }).click();

    await controller.locator(".now-panel").click();
    await controller.keyboard.press("ArrowRight");
    await expect(stage.locator("#stage-now")).toHaveText("Kai - Second Song");

    await controller.locator("#singer-input").fill("Typing should ignore arrows");
    await controller.keyboard.press("ArrowLeft");
    await expect(stage.locator("#stage-now")).toHaveText("Kai - Second Song");

    await controller.locator("#singer-input").blur();
    await controller.keyboard.press("ArrowLeft");
    await expect(stage.locator("#stage-now")).toHaveText("Lena - First Song");

    await context.close();
});

test("controller search and escape shortcuts manage operator focus", async ({ page }) => {
    await page.goto("/?role=controller");

    await page.keyboard.press("/");
    await expect(page.locator("#queue-search")).toBeFocused();

    await page.locator("#bulk-input").fill("Ari | Spotlight | dQw4w9WgXcQ");
    await page.locator("#bulk-add").click();
    await page.locator("#queue-search").fill("missing");
    await expect(page.locator("#queue-list")).toContainText("No queue items match that search.");

    await page.locator(".now-panel").click();
    await page.keyboard.press("Escape");
    await expect(page.locator("#queue-search")).toHaveValue("");
    await expect(page.locator(".queue-item")).toHaveCount(1);

    await page.locator(".queue-item").first().locator("button", { hasText: "Edit" }).click();
    await expect(page.locator("#song-form-title")).toHaveText("Edit singer");
    await page.locator(".now-panel").click();
    await page.keyboard.press("Escape");
    await expect(page.locator("#song-form-title")).toHaveText("Add singer");
    await expect(page.locator("#singer-input")).toHaveValue("");
});

test("queue search filters without changing playback", async ({ page }) => {
    await page.goto("/?role=controller");

    await page.locator("#singer-input").fill("Ari");
    await page.locator("#title-input").fill("Spotlight");
    await page.locator("#video-input").fill("dQw4w9WgXcQ");
    await page.locator("button", { hasText: "Add to Queue" }).click();

    await page.locator("#singer-input").fill("Blair");
    await page.locator("#title-input").fill("Moonlight");
    await page.locator("#video-input").fill("9bZkp7q19f0");
    await page.locator("button", { hasText: "Add to Queue" }).click();

    await page.locator("#queue-search").fill("moon");
    await expect(page.locator(".queue-item")).toHaveCount(1);
    await expect(page.locator(".queue-item")).toContainText("Blair");
    await expect(page.locator("#controller-now")).toHaveText("Ari - Spotlight");

    await page.locator("#queue-search").fill("missing");
    await expect(page.locator("#queue-list")).toContainText("No queue items match that search.");
});

test("operator can skip singers without deleting them", async ({ browser }) => {
    const context = await browser.newContext();
    const stage = await context.newPage();
    const controller = await context.newPage();

    await stage.goto("/?role=stage");
    await controller.goto("/?role=controller");

    await controller.locator("#singer-input").fill("Ari");
    await controller.locator("#title-input").fill("First");
    await controller.locator("#video-input").fill("dQw4w9WgXcQ");
    await controller.locator("button", { hasText: "Add to Queue" }).click();

    await controller.locator("#singer-input").fill("Blair");
    await controller.locator("#title-input").fill("Waitlisted");
    await controller.locator("#video-input").fill("9bZkp7q19f0");
    await controller.locator("button", { hasText: "Add to Queue" }).click();

    await controller.locator("#singer-input").fill("Casey");
    await controller.locator("#title-input").fill("Ready");
    await controller.locator("#video-input").fill("fJ9rUzIMcZQ");
    await controller.locator("button", { hasText: "Add to Queue" }).click();

    await controller.locator(".queue-item").nth(1).locator("button", { hasText: "Skip" }).click();
    await expect(controller.locator("#queue-count")).toHaveText("3 songs, 1 skipped");
    await expect(controller.locator(".queue-item").nth(1)).toHaveClass(/is-skipped/);
    await expect(controller.locator(".queue-item").nth(1)).toContainText("Skipped - 9bZkp7q19f0");
    await expect(controller.locator("#controller-next")).toHaveText("Next: Casey - Ready");
    await expect(stage.locator("#stage-next")).toHaveText("Casey - Ready");

    await controller.locator("button", { hasText: "Next" }).click();
    await expect(controller.locator("#controller-now")).toHaveText("Casey - Ready");
    await expect(stage.locator("#stage-now")).toHaveText("Casey - Ready");

    await controller.locator(".queue-item").nth(1).locator("button", { hasText: "Unskip" }).click();
    await controller.locator(".queue-item").nth(1).locator("button", { hasText: "Play Now" }).click();
    await expect(controller.locator("#controller-now")).toHaveText("Blair - Waitlisted");

    await controller.locator(".queue-item").nth(1).locator("button", { hasText: "Skip" }).click();
    await expect(controller.locator("#controller-now")).toHaveText("Casey - Ready");

    await controller.locator("#undo-change").click();
    await expect(controller.locator("#controller-now")).toHaveText("Blair - Waitlisted");
    await expect(controller.locator(".queue-item").nth(1)).not.toHaveClass(/is-skipped/);

    await context.close();
});

test("operator can edit a queued song and undo the edit", async ({ browser }) => {
    const context = await browser.newContext();
    const stage = await context.newPage();
    const controller = await context.newPage();

    await stage.goto("/?role=stage");
    await controller.goto("/?role=controller");

    await controller.locator("#singer-input").fill("Taylor");
    await controller.locator("#title-input").fill("Old Title");
    await controller.locator("#video-input").fill("dQw4w9WgXcQ");
    await controller.locator("button", { hasText: "Add to Queue" }).click();

    await controller.locator(".queue-item").first().locator("button", { hasText: "Edit" }).click();
    await expect(controller.locator("#song-form-title")).toHaveText("Edit singer");
    await expect(controller.locator("#song-submit")).toHaveText("Save Changes");

    await controller.locator("#singer-input").fill("Taylor");
    await controller.locator("#title-input").fill("New Title");
    await controller.locator("#video-input").fill("9bZkp7q19f0");
    await controller.locator("#song-submit").click();

    await expect(controller.locator("#song-form-title")).toHaveText("Add singer");
    await expect(controller.locator("#controller-now")).toHaveText("Taylor - New Title");
    await expect(stage.locator("#stage-now")).toHaveText("Taylor - New Title");
    await expect(controller.locator(".queue-item")).toContainText("9bZkp7q19f0");

    await controller.locator("#undo-change").click();
    await expect(controller.locator("#controller-now")).toHaveText("Taylor - Old Title");
    await expect(controller.locator(".queue-item")).toContainText("dQw4w9WgXcQ");

    await context.close();
});

test("undo restores removed and reset queue items", async ({ page }) => {
    await page.goto("/?role=controller");
    await expect(page.locator("#undo-change")).toBeDisabled();

    await page.locator("#singer-input").fill("Ivy");
    await page.locator("#title-input").fill("Opening");
    await page.locator("#video-input").fill("dQw4w9WgXcQ");
    await page.locator("button", { hasText: "Add to Queue" }).click();

    await page.locator("#singer-input").fill("Noah");
    await page.locator("#title-input").fill("Encore");
    await page.locator("#video-input").fill("9bZkp7q19f0");
    await page.locator("button", { hasText: "Add to Queue" }).click();

    await page.locator(".queue-item").nth(1).locator("button", { hasText: "Remove" }).click();
    await expect(page.locator(".queue-item")).toHaveCount(1);
    await expect(page.locator("#undo-change")).toBeEnabled();

    await page.locator("#undo-change").click();
    await expect(page.locator(".queue-item")).toHaveCount(2);
    await expect(page.locator("#ops-status")).toHaveText("Undid: Removed Noah - Encore.");
    await expect(page.locator("#undo-change")).toBeDisabled();

    page.once("dialog", dialog => dialog.accept());
    await page.locator("#reset-queue").click();
    await expect(page.locator(".queue-item")).toHaveCount(0);
    await expect(page.locator("#undo-change")).toBeEnabled();

    await page.locator("#undo-change").click();
    await expect(page.locator(".queue-item")).toHaveCount(2);
    await expect(page.locator("#controller-now")).toHaveText("Ivy - Opening");
});

test("restart command seeks the stage player to the beginning", async ({ browser }) => {
    const context = await browser.newContext();
    const stage = await context.newPage();
    const controller = await context.newPage();

    await stage.goto("/?role=stage");
    await controller.goto("/?role=controller");
    await stage.evaluate(() => {
        window.__restartCalls = [];
        playerReady = true;
        player = {
            setVolume() {},
            cueVideoById() {},
            loadVideoById() {},
            stopVideo() {},
            seekTo(time, allowSeekAhead) {
                window.__restartCalls.push(["seekTo", time, allowSeekAhead]);
            },
            playVideo() {
                window.__restartCalls.push(["playVideo"]);
            }
        };
    });

    await controller.locator("#singer-input").fill("Jo");
    await controller.locator("#title-input").fill("Again");
    await controller.locator("#video-input").fill("fJ9rUzIMcZQ");
    await controller.locator("button", { hasText: "Add to Queue" }).click();
    await expect(stage.locator("#stage-now")).toHaveText("Jo - Again");

    await controller.locator("button", { hasText: "Restart" }).click();
    await expect.poll(() => stage.evaluate(() => window.__restartCalls)).toEqual([
        ["seekTo", 0, true],
        ["playVideo"]
    ]);

    await context.close();
});

test("stage shows a YouTube fallback when embeds are blocked", async ({ browser }) => {
    const context = await browser.newContext();
    const stage = await context.newPage();
    const controller = await context.newPage();

    await stage.goto("/?role=stage");
    await controller.goto("/?role=controller");
    await stage.evaluate(() => {
        playerReady = true;
        player = {
            setVolume() {},
            cueVideoById() {},
            loadVideoById() {},
            stopVideo() {},
            playVideo() {},
            pauseVideo() {}
        };
    });

    await controller.locator("#singer-input").fill("Mo");
    await controller.locator("#title-input").fill("Blocked Song");
    await controller.locator("#video-input").fill("dQw4w9WgXcQ");
    await controller.locator("button", { hasText: "Add to Queue" }).click();
    await expect(stage.locator("#stage-now")).toHaveText("Mo - Blocked Song");

    await stage.evaluate(() => handlePlayerError({ data: 150 }));
    await expect(stage.locator("#stage-player-error")).toBeVisible();
    await expect(stage.locator("#stage-player-error-title")).toHaveText("This video is blocked from embeds");
    await expect(stage.locator("#stage-player-error-message")).toContainText("disabled playback on other websites");
    await expect(stage.locator("#stage-player-error-link")).toHaveAttribute("href", "https://www.youtube.com/watch?v=dQw4w9WgXcQ");

    await context.close();
});

test("primary views render non-empty screenshots", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await expect(page.locator("#lobby-view")).toBeVisible();
    expect((await page.screenshot()).length).toBeGreaterThan(10_000);

    await page.goto("/?role=controller");
    await page.locator("#singer-input").fill("Riley");
    await page.locator("#title-input").fill("Wide View");
    await page.locator("#video-input").fill("fJ9rUzIMcZQ");
    await page.locator("button", { hasText: "Add to Queue" }).click();
    await expect(page.locator(".queue-item")).toHaveCount(1);
    expect((await page.screenshot()).length).toBeGreaterThan(10_000);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator("#controller-view")).toBeVisible();
    expect((await page.screenshot()).length).toBeGreaterThan(10_000);
});
