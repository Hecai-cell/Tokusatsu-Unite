// 壁纸窗口启动时绘制特效。音效与画面的时间轴各自推进。
class WallpaperStartupTransition {
    constructor(canvas, audio) {
        this.canvas = canvas;
        this.audio = audio;
        this.active = false;
    }

    prepare(wallpaper) {
        this.reset();
        this.wallpaper = wallpaper;
        this.canvas.hidden = false;
        this.effects = new WallpaperStartupEffects(this.canvas);
        this.effects.resize(wallpaper);
        this.effects.draw(0);
        this.active = true;
    }

    async play() {
        if (!this.active) return;

        this.audio.play().catch(error => console.warn('[Wallpaper] 无法播放开机音效:', error));
        try {
            await this.animate();
        } catch (error) {
            this.stopAudio();
            throw error;
        } finally {
            this.hide();
        }
    }

    animate() {
        return new Promise((resolve, reject) => {
            const start = performance.now();
            const draw = (now) => {
                const time = (now - start) / 1000;
                if (time >= STARTUP_DURATION) {
                    resolve();
                    return;
                }

                try {
                    this.effects.resize(this.wallpaper);
                    this.effects.draw(time);
                    requestAnimationFrame(draw);
                } catch (error) {
                    reject(error);
                }
            };
            requestAnimationFrame(draw);
        });
    }

    hide() {
        this.canvas.hidden = true;
        this.canvas.width = this.canvas.height = 1;
        this.effects = null;
        this.wallpaper = null;
        this.active = false;
    }

    reset() {
        this.hide();
        this.stopAudio();
    }

    stopAudio() {
        this.audio.pause();
        this.audio.currentTime = 0;
    }
}
