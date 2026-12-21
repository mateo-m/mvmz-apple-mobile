window.onload = () =>
    requestAnimationFrame(() => {
        const video = document.createElement("video");
        console.log(`plays inline: ${video.playsInline}`);
    });
