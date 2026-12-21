// 播放时长与特效编排的时间轴分开，压缩节奏后仍保留完整显影。
const STARTUP_DURATION = 4;
const STARTUP_TIMELINE_DURATION = 8.3;
const STARTUP_TAU = 2 * Math.PI;

function startupEase(start, end, value) {
    const progress = Math.max(0, Math.min(1, (value - start) / (end - start)));
    return progress * progress * (3 - 2 * progress);
}

function startupRandom(seed) {
    return () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
    };
}

class WallpaperStartupEffects {
    constructor(canvas) {
        this.canvas = canvas;
        this.context = canvas.getContext('2d', { alpha: true });
        if (!this.context) throw new Error('无法创建开机动画画布');
        this.sprites = [190, 215, 252, 294, 153, 49].map(hue => this.makeGlow(hue));
        const random = startupRandom(24555);
        this.rays = Array.from({ length: 104 }, () => ({
            angle: random() * STARTUP_TAU,
            reach: 0.2 + random() * 0.95,
            phase: random(),
            width: 0.3 + random() * 2.5,
            color: Math.floor(random() * this.sprites.length)
        }));
        this.circuits = Array.from({ length: 154 }, (_, index) => {
            const wall = index % 4;
            const x = (random() * 2 - 1) * 0.96;
            const y = (random() * 2 - 1) * 0.60;
            return {
                x: wall < 2 ? (wall === 0 ? -1 : 1) : x,
                y: wall < 2 ? y : (wall === 2 ? -0.61 : 0.61),
                alongX: wall >= 2,
                depth: random(),
                span: 0.10 + random() * 0.75,
                width: 0.5 + random() * 2.15,
                branch: random() > 0.33,
                tint: [193, 199, 225, 257, 288, 165][Math.floor(random() * 6)]
            };
        });
        this.traces = Array.from({ length: 102 }, () => ({
            x: random(), y: random(), depth: random(), length: 0.05 + random() * 0.24,
            bend: 0.012 + random() * 0.041, hue: [184, 201, 225, 262, 310, 157][Math.floor(random() * 6)],
            weight: 0.5 + random() ** 2 * 2.8, vertical: random() < 0.41
        }));
        this.particles = Array.from({ length: 620 }, () => ({
            x: (random() + random() + random() - 1.5) * 2 / 3,
            y: random(),
            phase: random(),
            velocity: 0.42 + random() * 1.2,
            size: 0.4 + random() ** 2 * 6,
            tint: [173, 188, 196, 217, 259][Math.floor(random() * 5)]
        }));
    }

    makeGlow(hue) {
        const sprite = document.createElement('canvas');
        sprite.width = sprite.height = 128;
        const context = sprite.getContext('2d');
        const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
        gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
        gradient.addColorStop(0.11, `hsla(${hue},100%,88%,0.90)`);
        gradient.addColorStop(0.31, `hsla(${hue},100%,65%,0.46)`);
        gradient.addColorStop(0.66, `hsla(${hue},98%,53%,0.14)`);
        gradient.addColorStop(1, `hsla(${hue},95%,42%,0)`);
        context.fillStyle = gradient;
        context.fillRect(0, 0, 128, 128);
        return sprite;
    }

    glow(x, y, radiusX, radiusY, color, opacity, rotation = 0) {
        if (opacity <= 0.002) return;
        const context = this.context;
        context.save();
        context.globalAlpha = Math.min(1, opacity);
        context.translate(x, y);
        context.rotate(rotation);
        context.drawImage(this.sprites[color], -radiusX, -radiusY, radiusX * 2, radiusY * 2);
        context.restore();
    }

    resize(wallpaper) {
        const bounds = this.canvas.getBoundingClientRect();
        const scale = Math.min(window.devicePixelRatio, 1920 / bounds.width, 1080 / bounds.height);
        const width = Math.max(1, Math.round(bounds.width * scale));
        const height = Math.max(1, Math.round(bounds.height * scale));
        const imageKey = wallpaper.naturalWidth ? wallpaper.currentSrc : '';
        if (this.width === width && this.height === height && this.imageKey === imageKey) return;
        if (this.width !== width || this.height !== height) {
            this.width = this.canvas.width = width;
            this.height = this.canvas.height = height;
            this.unit = height / 720;
            this.focalLength = height * 0.75;
        }
        this.imageKey = imageKey;
        this.tiles = this.buildWallpaperTiles(wallpaper);
    }

    draw(elapsed) {
        const time = elapsed * STARTUP_TIMELINE_DURATION / STARTUP_DURATION;
        const context = this.context;
        const { width, height } = this;
        const tunnel = 1 - startupEase(2.75, 4.35, time);
        const finish = startupEase(6.35, STARTUP_TIMELINE_DURATION, time);
        const light = 1 - finish;
        this.centerX = width * (0.49 + 0.025 * Math.sin(time * 1.58) * tunnel);
        this.centerY = height * (0.46 - 0.18 * startupEase(0.7, 3.2, time) * tunnel);
        this.shift = 0.13 * Math.sin(time * 1.35) * tunnel + 0.09 * (1 - tunnel);

        context.clearRect(0, 0, width, height);
        context.fillStyle = '#020713';
        context.fillRect(0, 0, width, height);
        context.globalCompositeOperation = 'lighter';
        this.drawAtmosphere(time, tunnel, light);
        this.drawTunnel(time, tunnel, light);
        this.drawTraces(time, tunnel, light);
        this.drawLightRays(time, tunnel, light);
        this.drawCore(time, tunnel, light);
        this.drawParticles(time, light);
        this.revealWallpaper(time);
        context.globalCompositeOperation = 'source-over';
        context.globalAlpha = 1;
    }

    drawAtmosphere(time, tunnel, light) {
        const column = startupEase(2.6, 4.2, time) * (1 - startupEase(5.1, 6.2, time));
        const { width, height, centerX, centerY } = this;
        this.glow(centerX, centerY, width * 0.83, height * 0.91, 2, (0.26 + 0.28 * tunnel) * light);
        this.glow(centerX - width * 0.35, height * 0.63, width * 0.38, height * 0.94, 1, light * 0.39, -0.43);
        this.glow(centerX + width * 0.37, height * 0.46, width * 0.48, height * 0.79, 3, light * 0.31, -0.59);

        for (let index = 0; index < 18; index++) {
            const phase = index * 2.39996 + time * (index % 2 ? 0.45 : -0.55);
            const x = centerX + Math.sin(phase) * width * (0.19 + index % 4 * 0.10);
            const y = height * (0.48 + 0.43 * Math.cos(phase * 0.87));
            const color = [2, 0, 4, 3, 1, 0, 2, 5, 0][index % 9];
            const opacity = (0.20 + 0.19 * Math.sin(phase + time * 2) + column * 0.23) * light;
            this.glow(x, y, width * (0.018 + index % 3 * 0.023), height * (0.44 + index % 5 * 0.09),
                color, opacity, Math.sin(phase * 0.42) * (0.72 - column * 0.49));
        }
    }

    project(x, y, depth) {
        const perspective = this.focalLength / depth;
        return [
            this.centerX + (x + y * this.shift) * perspective,
            this.centerY + (y - x * this.shift) * perspective
        ];
    }

    drawTunnel(time, tunnel, light) {
        const context = this.context;
        const size = this.unit;
        const speed = time * 0.26 + 0.32 * startupEase(0.05, 2.9, time) + 0.17 * startupEase(2.75, 4, time);
        const drift = 0.19 * (1 - tunnel) * Math.sin(time * 0.9);
        context.lineJoin = 'miter';
        for (const circuit of this.circuits) {
            const phase = (circuit.depth + speed) % 1;
            const depth = 3.35 - 3.04 * phase;
            const far = depth + circuit.span;
            const sideways = circuit.alongX;
            const delta = (sideways ? 0.16 : 0.13) * Math.sign((sideways ? circuit.x : circuit.y) + 0.01);
            const x = circuit.x + drift;
            const y = circuit.y;
            const start = this.project(x, y, far);
            const elbow = this.project(x, y, depth + circuit.span * 0.44);
            const bendX = sideways ? x + delta : x;
            const bendY = sideways ? y : y + delta;
            const bend = this.project(bendX, bendY, depth + circuit.span * 0.44);
            const end = this.project(bendX, bendY, depth);
            const opacity = light * (0.39 + tunnel * 0.33) * startupEase(0.005, 0.12, phase) *
                (1 - startupEase(0.88, 0.999, phase));

            context.beginPath();
            context.moveTo(...start);
            context.lineTo(...elbow);
            if (circuit.branch) {
                context.lineTo(...bend);
                context.lineTo(...end);
            } else {
                context.lineTo(...this.project(x, y, depth));
            }
            context.lineWidth = Math.max(0.7, size * circuit.width / depth);
            context.strokeStyle = `hsla(${circuit.tint},89%,71%,${opacity})`;
            context.stroke();

            if (circuit.branch && circuit.width > 1.52) {
                context.fillStyle = `hsla(${circuit.tint},99%,82%,${opacity * 0.89})`;
                const dot = (0.9 + circuit.width * 0.60) * size / depth;
                context.fillRect(end[0] - dot / 2, end[1] - dot / 2, dot, dot);
            }
        }

        // 四个壁面上的横向连接线随纵深推进，退去时留下斜向电路。
        for (let index = 0; index < 24; index++) {
            const phase = (index / 24 + speed) % 1;
            const depth = 3.1 * (1 - phase) + 0.28;
            const alpha = startupEase(0.06, 0.27, phase) * (1 - startupEase(0.79, 0.98, phase)) * light;
            const left = this.project(-1.04, 0.61, depth);
            const right = this.project(1.04, 0.61, depth);
            const top = this.project(1.04, -0.61, depth);
            context.beginPath();
            context.moveTo(...left);
            context.lineTo(...right);
            context.lineTo(...top);
            context.lineWidth = Math.max(0.6, size * (index % 3 === 0 ? 2.2 : 1) / depth);
            context.strokeStyle = `rgba(126,195,255,${alpha * (0.20 + 0.22 * tunnel)})`;
            context.stroke();
        }
    }

    drawTraces(time, tunnel, light) {
        const { context, width, height, centerX, unit } = this;
        const spin = this.shift * 0.7;
        const sweep = 0.16 + 0.32 * (1 - tunnel);
        const shimmer = 0.62 + 0.38 * Math.sin(time * 3.5) ** 2;
        for (const trace of this.traces) {
            const phase = (trace.depth + time * (0.20 + trace.weight * 0.063)) % 1;
            const alpha = Math.sin(phase * Math.PI) * light * shimmer * (0.47 + tunnel * 0.34);
            const x = ((trace.x + phase * sweep) % 1) * width;
            const y = ((trace.y + phase * 0.45) % 1) * height + (x - centerX) * spin;
            const run = trace.length * width * (0.29 + phase * 0.88);
            const rise = trace.bend * height * (0.42 + phase);

            context.beginPath();
            context.moveTo(x, y);
            if (trace.vertical) {
                context.lineTo(x + rise, y - run * 0.56);
                context.lineTo(x + rise * 3.7, y - run * 0.56 - rise * spin);
            } else {
                context.lineTo(x + run * 0.40, y + run * spin * 0.40);
                context.lineTo(x + run * 0.48, y - rise + run * spin * 0.48);
                context.lineTo(x + run, y - rise + run * spin);
            }
            context.lineWidth = Math.max(0.6, unit * trace.weight * 4);
            context.strokeStyle = `hsla(${trace.hue},100%,59%,${alpha * 0.18})`;
            context.stroke();
            context.lineWidth = Math.max(0.6, unit * trace.weight);
            context.strokeStyle = `hsla(${trace.hue},100%,${trace.weight > 2 ? 86 : 70}%,${alpha})`;
            context.stroke();
        }
    }

    drawLightRays(time, tunnel, light) {
        const { context, centerX, centerY, width, height, unit } = this;
        const burst = 0.70 + 0.30 * Math.sin(time * 10.5 + Math.sin(time * 3)) ** 2;
        for (const ray of this.rays) {
            const flow = (ray.phase + time * (0.49 + ray.phase * 0.27)) % 1;
            const alpha = Math.sin(Math.PI * flow) * (0.12 + tunnel * burst * 0.46) * light;
            const angle = ray.angle + time * 0.18 + this.shift;
            const outerX = Math.cos(angle) * width * ray.reach;
            const outerY = Math.sin(angle) * height * ray.reach;
            const inner = 0.045 + flow ** 2 * 0.47;
            const outer = inner + ray.reach * (0.21 + 0.46 * flow);
            const startX = centerX + outerX * inner;
            const startY = centerY + outerY * inner;
            const endX = centerX + outerX * outer;
            const endY = centerY + outerY * outer;

            if (ray.width > 2.4) {
                const length = Math.hypot(endX - startX, endY - startY);
                this.glow((startX + endX) / 2, (startY + endY) / 2, length * 0.91,
                    unit * (15 + ray.width * 11), ray.color, alpha * 1.04,
                    Math.atan2(endY - startY, endX - startX));
            }

            context.beginPath();
            context.moveTo(startX, startY);
            context.lineTo(endX, endY);
            context.lineWidth = Math.max(0.65, unit * ray.width * (0.56 + 0.60 * tunnel));
            context.strokeStyle = `rgba(171,232,255,${alpha * (0.46 + ray.width / 5)})`;
            context.stroke();
        }
    }

    drawCore(time, tunnel, light) {
        const { context, width, height, centerX, centerY, unit } = this;
        const pulse = 0.76 + 0.24 * Math.sin(time * 8.7 + 0.2) ** 2;
        const collapse = 1 - startupEase(2.2, 3.52, time);
        const column = startupEase(2.65, 3.62, time) * (1 - startupEase(4.65, 5.76, time));
        const flash = collapse * pulse * light;
        const materialize = startupEase(4.12, 5.20, time) * (1 - startupEase(5.20, 6.23, time)) * light;

        this.glow(centerX, centerY, width * 0.89, height * 1.23, 0, flash * 0.84);
        this.glow(centerX + width * 0.11, centerY - height * 0.07, width * 0.78, height * 0.52, 0, flash * 0.70, -0.27);
        this.glow(centerX, centerY, height * 0.69, height * 0.78, 1, flash * 0.97);
        this.glow(centerX, centerY, height * 0.40, height * 0.50, 0, flash * 1.43);
        this.glow(centerX, centerY, width * 0.92, height * 0.15, 0, flash * 0.68, -0.13);
        this.glow(centerX, centerY, height * 0.20, height * 1.03, 0, flash * 0.83, -0.25);

        for (let index = 0; index < 12; index++) {
            const phase = (index / 12 + time * 0.31) % 1;
            const radius = height * (0.10 + phase * 0.63);
            context.beginPath();
            context.ellipse(centerX, centerY, radius, radius * (0.60 + (index % 4) * 0.18),
                0.62 + index * 0.51 + time * 0.83, phase * STARTUP_TAU,
                phase * STARTUP_TAU + (0.65 + (index % 5) * 0.28) * Math.PI);
            context.lineWidth = Math.max(0.7, unit * (0.7 + (index % 4) * 0.75));
            context.strokeStyle = `rgba(199,253,255,${Math.sin(phase * Math.PI) * tunnel * light * 0.66})`;
            context.stroke();
        }

        this.glow(centerX, height * 0.52, width * 0.26, height * 0.91, 4, column * 0.72);
        this.glow(centerX, height * 0.58, width * 0.13, height * 0.84, 0, column * 0.86);
        this.glow(centerX, height * 0.51, width * 0.031, height * 0.98, 0, column * 0.91);
        this.glow(centerX, height * 0.51, width * 0.007, height * 0.78, 0, column * 0.97);
        this.glow(centerX, height * 0.46, width * 0.29, height * 0.48, 0, materialize * 0.88);
        this.glow(centerX, height * 0.47, width * 0.13, height * 0.27, 0, materialize * 0.68);
    }

    drawParticles(time, light) {
        const { context, centerX, width, height, unit } = this;
        const column = startupEase(2.50, 3.73, time);
        const expansion = startupEase(4.42, 5.84, time);
        const focus = 1 - startupEase(2.80, 4.35, time) * 0.83 + expansion * 0.54;
        const envelope = (0.16 + column * 0.84) * light;
        context.lineWidth = Math.max(0.6, unit * 0.8);
        for (const particle of this.particles) {
            const flow = (particle.phase + time * particle.velocity * 0.34) % 1;
            const wave = Math.sin(time * 2.1 + particle.y * 9 + particle.phase * 4) * expansion;
            const x = centerX + width * (particle.x * focus * 0.63 + wave * 0.027);
            const y = height * (1.12 - flow * 1.26);
            const opacity = Math.sin(flow * Math.PI) * envelope * (0.28 + particle.phase * 0.69);
            const size = Math.max(1, particle.size * unit * (0.76 + column * 0.44));
            if (particle.phase < 0.34) {
                context.strokeStyle = `hsla(${particle.tint},100%,80%,${opacity * 0.82})`;
                context.strokeRect(x, y, size * 1.21, size * 1.21);
            } else {
                context.fillStyle = `hsla(${particle.tint},100%,${particle.size > 4 ? 92 : 77}%,${opacity})`;
                context.fillRect(x, y, size, size * (particle.phase > 0.87 ? 5 + column * 19 : 1));
            }

            if (particle.size > 5.8) this.glow(x, y, size * 5, size * 5, 0, opacity * 0.74);
        }
    }

    buildWallpaperTiles(wallpaper) {
        const rows = 44;
        const columns = Math.max(12, Math.round(rows * this.width / this.height));
        const colors = this.sampleWallpaper(wallpaper, columns, rows);
        const random = startupRandom(37973);
        const tiles = [];
        for (let row = 0; row < rows; row++) {
            for (let column = 0; column < columns; column++) {
                const x = column / columns;
                const y = row / rows;
                const offset = (row * columns + column) * 4;
                const luminance = colors ? (colors[offset] * 0.21 + colors[offset + 1] * 0.72 +
                    colors[offset + 2] * 0.07) * colors[offset + 3] / 65025 : 0.33;
                const distance = Math.hypot((x - 0.49) * 1.25, (y - 0.47) * 0.65);
                const arrival = 4.64 + distance * 2.7 - luminance * 0.56 + random() * 0.32;
                const left = Math.floor(x * this.width);
                const top = Math.floor(y * this.height);
                tiles.push({
                    x: left,
                    y: top,
                    width: Math.floor((column + 1) * this.width / columns) - left,
                    height: Math.floor((row + 1) * this.height / rows) - top,
                    arrival,
                    luminance
                });
            }
        }
        return tiles;
    }

    sampleWallpaper(wallpaper, columns, rows) {
        if (!wallpaper.naturalWidth || !wallpaper.naturalHeight) return null;
        const sample = document.createElement('canvas');
        sample.width = columns;
        sample.height = rows;
        const context = sample.getContext('2d', { willReadFrequently: true });
        if (!context) return null;
        // 使用和实际壁纸 object-fit: cover 一致的取景区域。
        const scale = Math.max(this.width / wallpaper.naturalWidth, this.height / wallpaper.naturalHeight);
        const width = this.width / scale;
        const height = this.height / scale;
        context.drawImage(wallpaper, (wallpaper.naturalWidth - width) / 2, (wallpaper.naturalHeight - height) / 2,
            width, height, 0, 0, columns, rows);
        try {
            return context.getImageData(0, 0, columns, rows).data;
        } catch (error) {
            if (error.name !== 'SecurityError') throw error;
            return null;
        }
    }

    revealWallpaper(time) {
        if (time < 4.15) return;
        const { context, width, height, unit } = this;
        const dissolve = startupEase(6.45, STARTUP_TIMELINE_DURATION, time);
        const masks = Array.from({ length: 13 }, () => new Path2D());
        const edges = Array.from({ length: 8 }, () => new Path2D());
        for (const tile of this.tiles) {
            const progress = startupEase(tile.arrival, tile.arrival + 0.85, time);
            const alpha = progress * (0.43 + 0.54 * tile.luminance);
            const mask = Math.round(alpha * 12);
            if (mask) {
                const spread = startupEase(tile.arrival, tile.arrival + 0.25, time);
                const inset = (1 - spread) * Math.min(tile.width, tile.height) * 0.30;
                masks[mask].rect(tile.x + inset, tile.y + inset, tile.width - 2 * inset, tile.height - 2 * inset);
            }

            const spark = startupEase(tile.arrival - 0.23, tile.arrival + 0.06, time) *
                (1 - startupEase(tile.arrival + 0.07, tile.arrival + 0.53, time));
            const outline = progress * (1 - startupEase(5.55, 6.65, time)) * tile.luminance;
            const edge = Math.min(7, Math.round((spark * (1.6 + 4.3 * tile.luminance) + outline * 3.1) * (1 - dissolve)));
            if (edge) {
                edges[edge].rect(tile.x + tile.width * 0.14, tile.y + tile.height * 0.14,
                    tile.width * 0.73, tile.height * 0.73);
            }
        }

        context.globalCompositeOperation = 'destination-out';
        context.fillStyle = '#000';
        for (let index = 1; index < masks.length; index++) {
            context.globalAlpha = index / 12;
            context.fill(masks[index]);
        }

        context.globalCompositeOperation = 'lighter';
        context.strokeStyle = '#a2f5ff';
        context.fillStyle = '#1fa9ff';
        context.lineWidth = Math.max(0.7, unit * 1.05);
        for (let index = 1; index < edges.length; index++) {
            context.globalAlpha = index / 35;
            context.fill(edges[index]);
            context.globalAlpha = index / 10;
            context.stroke(edges[index]);
        }

        context.globalCompositeOperation = 'destination-out';
        context.globalAlpha = dissolve;
        context.fillStyle = '#000';
        context.fillRect(0, 0, width, height);
        context.globalAlpha = 1;
    }
}
