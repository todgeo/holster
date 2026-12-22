"use strict";

(() => {
  async function toggleInPage() {
    if (!document.pictureInPictureEnabled || typeof HTMLVideoElement === "undefined") {
      return { error: "Picture-in-Picture is not available on this page." };
    }

    if (document.pictureInPictureElement) {
      try {
        await document.exitPictureInPicture();
        return { action: "exited" };
      } catch (error) {
        return { error: error?.message || "Could not exit Picture-in-Picture." };
      }
    }

    const videos = Array.from(document.querySelectorAll("video")).filter((video) =>
      video instanceof HTMLVideoElement && video.isConnected && !video.ended
    );
    if (!videos.length) return { error: "No accessible video was found on this page." };

    const score = (video) => {
      const rect = video.getBoundingClientRect();
      const visibleWidth = Math.max(0, Math.min(rect.right, innerWidth) - Math.max(rect.left, 0));
      const visibleHeight = Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0));
      const visibleArea = visibleWidth * visibleHeight;
      const playingBonus = !video.paused ? Math.max(1, innerWidth * innerHeight) : 0;
      return playingBonus + visibleArea + (video.videoWidth * video.videoHeight / 100);
    };
    const video = videos.reduce((best, candidate) => score(candidate) > score(best) ? candidate : best);

    try {
      await video.requestPictureInPicture();
      return { action: "entered" };
    } catch (error) {
      const message = error?.name === "NotAllowedError"
        ? "Safari did not preserve the click permission needed for Picture-in-Picture."
        : error?.message || "This video cannot enter Picture-in-Picture.";
      return { error: message };
    }
  }

  globalThis.HolsterPiP = Object.freeze({ toggleInPage });
})();
