(() => {
    'use strict';
    const { DUR, CUES, EVENTS, SHOTS } = UniteTimeline;
    const stage = document.querySelector('#stage');
    const ctx = stage.getContext('2d', { alpha: false });
    const params = new URLSearchParams(location.search);
    const W = 1920, H = 1080;
    stage.width = Number(params.get('w')) || W;
    stage.height = Number(params.get('h')) || H;
    const ink = '#06101a', cyan = '#45e6ff', blue = '#2f7fe0', gold = '#e8b23a';
    const white = '#eaf7fc', muted = '#9abdc9', red = '#ff756d';
    const sans = '"Unite Noto","Microsoft YaHei","Noto Sans SC",sans-serif';
    const mono = 'Consolas,"Unite Noto","Microsoft YaHei",monospace';
    const tau = Math.PI * 2;
    const clamp = t => Math.max(0, Math.min(1, t));
    const ease = t => 1 - (1 - clamp(t)) ** 3;
    const smooth = t => clamp(t) ** 2 * (3 - 2 * clamp(t));
    const ramp = (t, start, duration = 0.65) => ease((t - start) / duration);
    const lerp = (a, b, n) => a + (b - a) * n;
    const rgb = (hex, alpha) => {
        const n = parseInt(hex.slice(1), 16);
        return 'rgba(' + [n >> 16, n >> 8 & 255, n & 255, clamp(alpha)].join(',') + ')';
    };

    function text(str, x, y, px, { color = white, weight = 650, align = 'left', family = sans } = {}) {
        ctx.font = weight + ' ' + px + 'px ' + family;
        ctx.fillStyle = color;
        ctx.textAlign = align;
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(str, x, y);
    }
    function line(points, color, width = 1, closed = false) {
        ctx.beginPath();
        points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
        if (closed) ctx.closePath();
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke();
    }
    function disc(x, y, r, fill) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, tau);
        ctx.fillStyle = fill;
        ctx.fill();
    }
    function arc(x, y, r, a, b, color, width = 1) {
        ctx.beginPath();
        ctx.arc(x, y, r, a, b);
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke();
    }
    function panel(x, y, w, h, fill, stroke, cut = 20) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + w - cut, y);
        ctx.lineTo(x + w, y + cut);
        ctx.lineTo(x + w, y + h);
        ctx.lineTo(x + cut, y + h);
        ctx.lineTo(x, y + h - cut);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
        if (stroke) {
            ctx.strokeStyle = stroke;
            ctx.lineWidth = 1.5;
            ctx.stroke();
        }
    }
    function label(str, x, y, color = cyan) {
        text(str, x, y, 25, { color, family: mono, weight: 600 });
    }
    function appear(progress, draw, offset = 30) {
        if (progress <= 0) return;
        ctx.save();
        ctx.globalAlpha *= progress;
        ctx.translate(0, (1 - progress) * offset);
        draw();
        ctx.restore();
    }
    const art = Object.fromEntries(Object.entries({
        console: 'console.png',
        blueprint: 'terminal-blueprint.jpg',
        totemOutline: 'totem-outline.webp',
        xOutline: 'x-outline.webp',
        totemLit: 'totem-lit.webp',
        xio: 'xio.webp',
        closed: 'terminal-closed.webp',
        open: 'terminal-open.webp',
        wallpaper: 'wallpaper.jpg',
    }).map(([key, src]) => {
        const image = new Image();
        image.src = 'assets/' + src;
        return [key, image];
    }));
    function picture(image, x, y, w, h, opacity = 1) {
        if (!image.naturalWidth || opacity <= 0) return;
        const scale = Math.min(w / image.naturalWidth, h / image.naturalHeight);
        const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
        ctx.save();
        ctx.globalAlpha *= opacity;
        ctx.drawImage(image, x + (w - width) / 2, y + (h - height) / 2, width, height);
        ctx.restore();
    }
    function route(points, t, color, strength = 1) {
        line(points, rgb(color, 0.34 * strength), 1.6);
        const lengths = points.slice(1).map(([x, y], i) => Math.hypot(x - points[i][0], y - points[i][1]));
        const total = lengths.reduce((sum, n) => sum + n, 0);
        let distance = ((t % 1 + 1) % 1) * total;
        for (let i = 0; i < lengths.length; i++) {
            if (distance <= lengths[i]) {
                const [x0, y0] = points[i], [x1, y1] = points[i + 1];
                const x = lerp(x0, x1, distance / lengths[i]), y = lerp(y0, y1, distance / lengths[i]);
                disc(x, y, 13, rgb(color, .09 * strength));
                disc(x, y, 4, rgb(color, strength));
                return;
            }
            distance -= lengths[i];
        }
    }

    function backdrop(t, accent) {
        ctx.fillStyle = ink;
        ctx.fillRect(0, 0, W, H);
        const light = ctx.createRadialGradient(1330, 458, 48, 1330, 458, 1190);
        light.addColorStop(0, rgb(accent, .134));
        light.addColorStop(.6, '#0a1824');
        light.addColorStop(1, ink);
        ctx.fillStyle = light;
        ctx.fillRect(0, 0, W, H);
        for (let x = 96; x < W; x += 64) line([[x, 144], [x, 936]], rgb(cyan, x % 256 === 96 ? .076 : .033));
        for (let y = 168; y < 970; y += 64) line([[96, y], [1824, y]], rgb(cyan, y % 256 === 168 ? .076 : .033));
        for (let x = 96; x < W; x += 128) {
            for (let y = 168; y < 970; y += 128) ctx.fillRect(x - 1, y - 1, 2, 2);
        }
        const horizon = 820;
        for (let i = -8; i <= 8; i++) {
            line([[W / 2 + i * 74, horizon], [W / 2 + i * 240, H]], rgb(cyan, .045));
        }
        const scan = 168 + ((t * 60) % 800);
        const band = ctx.createLinearGradient(0, scan - 70, 0, scan + 12);
        band.addColorStop(0, rgb(accent, 0));
        band.addColorStop(.88, rgb(accent, .021));
        band.addColorStop(1, rgb(accent, 0));
        ctx.fillStyle = band;
        ctx.fillRect(96, scan - 70, 1728, 82);

        [64, 1810].forEach((x, index) => {
            const sign = index === 0 ? 1 : -1;
            line([[x, 156], [x, 62], [x + sign * 76, 62]], rgb(accent, .62), 2);
            line([[x, 922], [x, 1018], [x + sign * 76, 1018]], rgb(accent, .62), 2);
        });
        line([[96, 134], [1824, 134]], rgb(cyan, .23));
        line([[96, 906], [1824, 906]], rgb(cyan, .24));
        for (let i = 0; i < 13; i++) {
            const x = 1508 + 18 * i;
            line([[x, 112], [x + 7, 100]], rgb(accent, i < 4 ? .72 : .23), 2);
        }
    }

    const outline = [
        [-1,-.76],[-.46,-.78],[0,-.34],[.46,-.78],[1,-.76],
        [.36,0],[1,.76],[.46,.78],[0,.34],[-.46,.78],[-1,.76],[-.36,0],
    ];
    function receiver(x, y, scale, t, boot, color = cyan, opening = 0, emblem = null) {
        if (boot <= 0) return;
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(scale, scale);
        ctx.globalAlpha *= boot;
        const angle = -.18 + .14 * Math.sin(t * .26);
        const cz = Math.cos(angle), sz = Math.sin(angle);
        const wing = t * .11;
        const radius = 255;
        arc(0, 0, radius + 26, -.95 + wing, 1.22 + wing, rgb(color,.42), 1.3);
        arc(0, 0, radius + 26, 1.44 + wing, 4.22 + wing, rgb(color,.23), 1.3);
        arc(0, 0, radius - 19, 0, tau, rgb(color,.20));
        arc(0, 0, radius - 61, -.11 - wing, 2.1 - wing, rgb(color,.19));
        for (let i = 0; i < 90; i++) {
            const a = i * tau / 90;
            const inner = radius + (i % 5 ? 4 : -6);
            line([[Math.cos(a) * inner, Math.sin(a) * inner],
                  [Math.cos(a) * (radius + 12), Math.sin(a) * (radius + 12)]],
                 rgb(color, i % 5 ? .21 : .52), i % 5 ? 1 : 2);
        }
        const faces = Array.from({ length: 5 }, (_, level) => {
            const depth = (level - 2) * (12 + opening * 12);
            return outline.map(([u, v]) => {
                const vx = u * 196 * (1 + (level - 2) * .029);
                const vy = v * 217;
                return [vx * cz - vy * sz + depth, vx * sz + vy * cz - depth * .41];
            });
        });
        if (!emblem) {
            faces.forEach((pts, i) => line(pts, rgb(i === 2 ? color : blue, i === 2 ? .93 : .54), i === 2 ? 3 : 1.5, true));
            outline.forEach((_, i) => {
                line([faces[0][i], faces[4][i]], rgb(color,.47), 1.5);
                if (i % 2 === 0) disc(...faces[2][i], 4.2, i % 4 ? color : gold);
            });
        }
        const glow = ctx.createRadialGradient(0, 0, 7, 0, 0, 158);
        glow.addColorStop(0, rgb(color,.25 + opening * .19));
        glow.addColorStop(1, rgb(color,0));
        disc(0, 0, 158, glow);
        if (emblem) picture(emblem, -208, -203, 416, 406);
        const a = wing + .6;
        const orbitX = Math.cos(a) * (radius + 26), orbitY = Math.sin(a) * (radius + 26);
        disc(orbitX, orbitY, 17, rgb(gold,.12));
        disc(orbitX, orbitY, 5, gold);
        line([[-23,0], [23,0]], rgb(color,.58));
        line([[0,-23], [0,23]], rgb(color,.58));
        disc(0, 0, 6 + 2 * Math.sin(t * 2.2), color);
        ctx.restore();
    }

    function signal(t) {
        const lock = ramp(t, .1, 2.4);
        const tag = ramp(t, .65, .5);
        const approach = smooth((t - .10) / 4.8);
        ctx.save();
        ctx.translate(997, 502);
        ctx.scale(.88 + approach * .14, .88 + approach * .14);
        ctx.translate(-997, -502);
        panel(161,156,1585,695,'#222326','#393c3f',68);
        panel(204,193,1370,620,'#0a0d12','#585c60',56);
        const crt = ctx.createRadialGradient(960,490,30,960,490,700);
        crt.addColorStop(0,'#183138');
        crt.addColorStop(1,'#0e151a');
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(228, 215, 1322, 576, 36);
        ctx.clip();
        ctx.fillStyle = crt;
        ctx.fillRect(228,215,1322,576);
        for (let y = 217; y < 794; y += 6) {
            line([[228,y],[1550,y]],rgb(cyan,.055));
        }
        const jump = Math.exp(-Math.max(0, t - EVENTS.contact) * 2.3);
        const beam = 220 + ((t * 210) % 570);
        ctx.fillStyle = rgb('#9bedd8',.08 + jump * .11);
        ctx.fillRect(228,beam,1322,9 + jump * 9);
        route([[228,671],[664,671],[851,484],[1160,484],[1252,392],[1550,392]],t*.36,'#92ead2',lock);
        receiver(1178,500,.63 + lock*.07,t,Math.max(.15,lock),'#9ce6cb',0,art.totemOutline);
        appear(tag, () => label('接收到讯号',285,333,'#a1edce'));
        appear(ramp(t,1.05,.82), () => text('如果屏幕那头',280,469,87,{weight:820,color:'#e7f5e9'}));
        appear(ramp(t,1.57,.89), () => text('回了一句呢？',280,580,87,{weight:820,color:'#a1edce'}));
        ctx.restore();
        for (let i = 0; i < 7; i++) line([[1610,562+i*20],[1692,562+i*20]],'#5a5c57',3);
        disc(1650,340,38,'#10161a');
        arc(1650,340,34,0,tau,'#656764',2);
        line([[1650,340],[1662,324]],'#aaa9a2',3);
        disc(1646,466,7,lock > .4 ? '#a1edce' : '#4e685c');
        ctx.restore();
        const x = lerp(180, 1740, smooth((t - 5.45) / 1.48));
        line([[x,217],[x,799]], rgb(cyan,.61*ramp(t,5.5)*(1-ramp(t,6.72,.27))),2);
    }

    function title(t) {
        const s = t - EVENTS.logo;
        receiver(1340, 499, 1.105, t, 1, cyan, ramp(s, .5, 2) * .54, art.xOutline);
        route([[96,704],[885,704],[1020,569],[1300,569]], t * .33, cyan);
        appear(ramp(s,.07,.48), () => label('特摄角色 AI 对话', 134, 315));
        appear(ramp(s,.16,.8), () => {
            ctx.save();
            ctx.beginPath();
            ctx.rect(120, 338, 790 * ramp(s, .1, 1.15), 176);
            ctx.clip();
            text('unite企划', 121, 494, 145, { weight: 900 });
            ctx.restore();
        });
        appear(ramp(s, .86, .8), () => text('让特摄角色在桌面回你一句。', 134, 607, 44, { color: muted }));
        appear(ramp(s, 1.18, .75), () => picture(art.xio, 134, 735, 157, 97));
        appear(ramp(s,1.2,.7), () => {
            line([[1302,221],[1530,221],[1585,275],[1790,275]], rgb(cyan,.51), 1.8);
            label('桌面对话终端', 1590, 320, muted);
            disc(1302,221,4,gold);
        });
    }

    function wave(x, y, width, t, color, amount) {
        const bars = 64, step = width / bars;
        for (let i = 0; i < bars; i++) {
            const shape = Math.sin(Math.PI * (i + 1) / (bars + 1)) ** .8;
            const local = Math.abs(Math.sin(t * 5.3 - i * .32) * Math.cos(t * 3.9 + i * .19));
            const h = 3 + shape * (9 + 52 * amount * local);
            ctx.fillStyle = rgb(color, .34 + local * .55);
            ctx.fillRect(x + i * step, y - h / 2, Math.max(2, step - 3.5), h);
        }
    }

    function exchange(t) {
        const s = t - 15;
        const reply = ramp(t, EVENTS.reply, .52);
        const unfold = smooth((t - EVENTS.fusion) / .70);
        const desktop = ramp(t, EVENTS.desktop, .72);
        ctx.save();
        ctx.globalAlpha *= 1 - desktop;
        const terminalX = 502, terminalY = 530;
        const impact = unfold > 0 ? Math.exp(-Math.max(0, t - EVENTS.fusion) * 3.9) : 0;
        receiver(terminalX, terminalY, 1.2 + impact * .07, t, .66, cyan, unfold, art.totemOutline);
        picture(art.closed, 183, 243, 638, 576, 1 - unfold);
        if (unfold > 0) {
            ctx.save();
            ctx.beginPath();
            const halfWidth = 370 * unfold;
            ctx.rect(terminalX - halfWidth, 215, halfWidth * 2, 626);
            ctx.clip();
            picture(art.open, 135, 232, 734, 606);
            ctx.restore();
        }
        if (impact > .01) {
            const span = 265 + (1 - impact) * 71;
            arc(terminalX, terminalY, span, -.95, 1.18, rgb(gold, impact * .63), 2.6);
            arc(terminalX, terminalY, span, 2.2, 4.30, rgb(cyan, impact * .8), 2.6);
        }
        route([[675,516],[744,516],[813,448],[880,448]], t * (reply ? -.44 : .37), reply ? gold : cyan);
        appear(ramp(s,.13,.55), () => {
            const pressed = t >= EVENTS.input && t < 19.82;
            panel(130, 188, 59, 59, pressed ? '#113d49' : '#091a25', pressed ? cyan : muted, 7);
            label('T', 151, 227, pressed ? white : muted);
            label(pressed ? '正在收音' : t < EVENTS.input ? '按住说话' : '松开 · 已发送', 203, 228);
            panel(891, 261, 851, 482, '#081b28', rgb(cyan,.50), 32);
            line([[915,320],[1714,320]], rgb(cyan,.21));
            label('对话情景演示', 932, 307, muted);
            disc(1688,298,7, reply ? gold : cyan);
        });
        appear(ramp(t,EVENTS.input,.52), () => {
            text('你', 935, 386, 32, { color: cyan });
            text('艾克斯！融合吧！', 929, 465, 65, { weight: 820 });
            wave(936, 511, 740, t, cyan, 1 - reply * .85);
        });
        appear(reply, () => {
            line([[935,552],[1703,552]], rgb(cyan,.20));
            text('艾克斯', 935, 601, 34, { color: gold });
            text('上吧！大地！', 929, 681, 73, { weight: 850, color: '#a6f5ff' });
        });
        ctx.restore();
        appear(desktop, () => {
            panel(132,245,884,543,'#071721',rgb(cyan,.63),20);
            panel(144,257,860,510,'#040606',null,11);
            picture(art.wallpaper, 144, 255, 860, 490);
            line([[144,748],[1004,748]],rgb(cyan,.29));
            label('项目壁纸',157,777,muted);
            text('和艾克斯对话。', 1101, 350, 71, { weight: 850 });
            label('按 Q 打开聊天窗', 1106, 417, cyan);
            panel(1103,467,632,326,'#091923',rgb(cyan,.57),17);
            picture(art.console, 1115, 478, 608, 304);
        });
    }

    function architecture(t) {
        const s = t - EVENTS.architecture;
        panel(1157,188,635,621,'#0a1e33',rgb(cyan,.49),26);
        label('终端设计蓝图',1184,244,cyan);
        const scan = ramp(s,.12,1.30);
        ctx.save();
        ctx.beginPath();
        ctx.rect(1178,269,593*scan,482);
        ctx.clip();
        picture(art.blueprint,1178,269,593,482);
        ctx.restore();
        if (scan > 0 && scan < .998) line([[1178+593*scan,274],[1178+593*scan,747]],rgb(cyan,1-scan),2.2);
        text('艾克斯终端',1760,779,27,{color:muted,align:'right'});
        appear(ramp(s,.08,.60), () => {
            label('对话链路', 128, 228);
            text('一轮对话要经过什么？', 121, 330, 73, { weight:850 });
        });
        const layers = [
            ['Electron', '桌面表现层', '壁纸 / 聊天 / 字幕'],
            ['Node', '对话编排层', '人设 / 对话 / 记忆'],
            ['Python', '本地服务层', '识别 / 推理 / 合成'],
        ];
        layers.forEach(([tech,name,summary], i) => {
            const x = 132 + i*330;
            appear(ramp(s,.42+i*.52,.63), () => {
                panel(x,384,302,149,'#0b202f',rgb(cyan,.38),15);
                label(tech,x+17,420);
                text(name,x+13,478,40,{weight:800});
                text(summary,x+16,515,25,{color:muted});
            },22);
        });
        appear(ramp(s,4.68,.82), () => {
            route([[323,707],[412,707]], (s-4.8)*.43, cyan);
            route([[604,707],[698,707],[746,642],[811,642]], (s-4.8)*.36, cyan);
            route([[604,707],[698,707],[746,769],[811,769]], (s-5)*.36, gold);
            disc(698,707,5,white);
            const outputs = [
                [132,662,'语音识别','ASR',cyan],
                [412,662,'对话推理','LLM',cyan],
                [812,597,'中文字幕','翻译',cyan],
                [812,725,'日语语音','IndexTTS',gold],
            ];
            outputs.forEach(([x,y,name,role,color],i) => {
                appear(ramp(s,4.79+i*.68,.59),() => {
                    panel(x,y,223,90,'#0d2230',rgb(color,.55),12);
                    text(name,x+17,y+44,36,{weight:800});
                    label(role,x+19,y+76,color);
                },16);
            });
        });
    }

    function diagnostics(t) {
        const s = t - EVENTS.diagnostic;
        ctx.fillStyle = '#201619';
        ctx.fillRect(64,151,1792,730);
        for (let x = 63; x < 1845; x += 43) {
            line([[x,178],[x+21,152]],rgb(red,x < 670 ? .52 : .23),8);
        }
        line([[591,197],[591,850]],rgb(red,.31),2);
        const lock = 1 + .025*Math.sin(s*3.2);
        receiver(313,455,.64*lock,t,.71,red,.67);
        panel(224,741,177,64,'#3b2527',rgb(red,.55),12);
        text('故障排查',312,784,30,{color:red,align:'center'});
        const rows = [
            ['本地视觉', '内置本地模型无法看图', '需要支持视觉的模型'],
            ['等待反馈', '非流式推理期间可能无即时反馈', '界面可能长时间停在「…」'],
            ['模型切换', '云端地址为空时会回退本地', '当前界面提示不明显'],
        ];
        appear(ramp(s,.04,.55), () => {
            label('已知缺陷', 645, 228, red);
            text('地球科技也有上限。', 639, 315, 73, { weight: 850 });
        });
        rows.forEach(([name, issue, info], index) => {
            const y = 354 + index * 160;
            appear(ramp(s, .5 + index * .51, .55), () => {
                panel(642,y,1133,137,'#2b1e24',rgb(red,.44),15);
                ctx.fillStyle = red;
                ctx.fillRect(642,y,5,137);
                disc(675,y+39,6,red);
                text(name, 699, y + 47, 28, { color: red });
                text(issue, 699, y + 107, 43, { weight: 770 });
                text(info, 1742, y + 46, 26, { align: 'right', color: '#edb5ac' });
            }, 19);
        });
    }

    function credits(t) {
        const s = t - EVENTS.credits;
        appear(ramp(s,.04,.6), () => text('特别鸣谢', 127, 328, 90, { weight: 850 }));
        [
            ['开源框架参考', '自负的魔方', 'github.com/morettt/my-neuro', cyan],
            ['项目音源', '斜辉脉脉', '哔哩哔哩 UP 主', gold],
        ].forEach(([kind,name,account,color], i) => {
            const x = 131 + i * 829;
            appear(ramp(s,.35+i*.38,.8), () => {
                panel(x,395,785,322,'#0a202b',rgb(color,.64),23);
                route([[x,395],[x + 745,395],[x + 782,432]], t * .27, color);
                label(kind,x+32,465,color);
                text(name,x+28,586,84,{weight:850});
                text(account,x+34,662,33,{color:muted,family:i ? sans : mono});
            });
        });
    }

    function handoff(t) {
        const s = t - EVENTS.handoff;
        const quote = ramp(t, EVENTS.quote, .38), handover = ramp(t, EVENTS.return, .42);
        const intro = ramp(s,.07,.52);
        const amber = '#efbd59';
        const headerColor = handover > .33 ? cyan : amber;
        panel(126,190,1668,645,'#091a26',rgb(blue,.63),23);
        line([[128,267],[1791,267]],rgb(cyan,.24));
        line([[1179,306],[1179,793]],rgb(cyan,.26),1.7);
        label('维护交接',157,243);
        disc(1741,229,5,headerColor);
        const exit = 1 - ramp(t, EVENTS.quote - .28,.28);
        appear(intro*exit, () => {
            text('工作日程已排满。',155,408,74,{weight:850});
            text('维护者暂离',159,512,48,{weight:720,color:amber});
        });
        const quoteExit = 1 - ramp(t,EVENTS.return - .28,.28);
        appear(quote*quoteExit, () => {
            text('我目前由于事务繁忙，',155,405,57,{weight:820});
            text('做好后就不再管理本项目，',155,508,57,{weight:820});
            text('项目开源所以可随意改动',155,611,57,{weight:850,color:'#a2f3ff'});
        });
        appear(handover, () => {
            text('当然了等我忙完这几个月，',155,404,60,{weight:850});
            text('要是没人做我可就做了',151,542,76,{weight:870,color:'#a2f3ff'});
        });
        const active = 1-handover;
        ctx.save();
        ctx.globalAlpha *= active;
        label('工作日程',1222,350,amber);
        for (let column=0; column<6; column++) {
            for (let row=0; row<3; row++) {
                const offset = row*6+column;
                const p = ramp(s,.29+offset*.10,.42);
                const x = 1222+column*79, y = 397+row*87;
                panel(x,y,68,73,'#102331',rgb(blue,.49),8);
                if (p) {
                    const height = 31+((offset*13)%27);
                    ctx.fillStyle = rgb(amber,.23+p*.43);
                    ctx.fillRect(x+9,y+61-height*p,50,height*p);
                }
            }
        }
        text('已排满',1220,733,42,{weight:770,color:amber});
        ctx.restore();
        appear(handover, () => {
            picture(art.totemOutline,1284,337,351,302);
            text('信号保持在线',1470,729,41,{weight:780,color:cyan,align:'center'});
        });
        route([[168,760],[888,760],[967,703],[1140,703]],s*.29,headerColor);
    }

    function release(t) {
        const s = t - EVENTS.release;
        const motion = Math.min(t, EVENTS.settle);
        const settle = ramp(s, .04, .72);
        receiver(1416, 493, 1.05, motion, .94, cyan, .39, art.totemLit);
        appear(settle, () => {
            text('unite企划', 122, 384, 126, { weight: 900 });
            text('信号给你留着。', 130, 491, 65, { weight: 780, color: cyan });
        });
        if (t < 80.05) {
            appear(1 - ramp(t, 79.60, .45), () => text('当然了等我忙完这几个月，要是没人做我可就做了', 134, 811, 41, { color: gold }));
        }
        const items = [['GitHub','开源源码'],['网盘','下载包']];
        items.forEach(([name,kind],i) => {
            const x = 132 + i * 407;
            appear(ramp(s, 1.05 + i * .29, .53), () => {
                panel(x,552,372,141,'#0a202b',rgb(i ? gold : cyan,.58),16);
                text(name,x+24,618,55,{weight:820});
                label(kind,x+27,666,muted);
            });
        });
        appear(ramp(s, 1.65, .6), () => label('链接将在发布时公布', 134, 758, muted));
    }

    function chrome(t, caption) {
        const accent = t >= 44 && t < 53 ? red : t >= 62 && t < 79 ? gold : cyan;
        ctx.fillStyle = accent;
        ctx.fillRect(96, 95, 10, 10);
        label('unite企划', 128, 110, white);
        if (t >= 15 && t < 30) text('桌面对话', 1790, 110, 25, { color: muted, align: 'right' });
        ctx.fillStyle = rgb(cyan,.24);
        ctx.fillRect(96, 912, 1728, 2);
        ctx.fillStyle = accent;
        ctx.fillRect(96, 912, 1728 * t / DUR, 2);
        if (!caption || params.get('captions') === '0' || window.UniteShowCaptions === false) return;
        const parts = caption.text.split('\n');
        if (parts.length === 1 && parts[0].length > 31) {
            const split = parts[0].indexOf('，', 8) + 1;
            if (split > 0) parts.splice(0, 1, caption.text.slice(0, split), caption.text.slice(split));
        }
        const y = parts.length > 1 ? 956 : 983;
        parts.forEach((part, i) => text(part, W / 2, y + i * 48, 46, { align: 'center', weight: 680 }));
    }

    const cuts = SHOTS.slice(1).map(shot => shot.t0);
    const scenes = [signal, title, exchange, architecture, diagnostics, credits, handoff, release];
    const accentAt = t => t >= 44 && t < 53 ? red : t >= 62 && t < 79 ? gold : cyan;
    function render(t) {
        t = Math.max(0, Math.min(DUR, Number(t) || 0));
        const caption = CUES.find(cue => t >= cue.t0 && t < cue.t1);
        ctx.setTransform(stage.width / W, 0, 0, stage.height / H, 0, 0);
        ctx.fillStyle = rgb(cyan,.11);
        backdrop(Math.min(t, EVENTS.settle), accentAt(t));
        const scene = cuts.filter(time => t >= time).length;
        scenes[scene](t);
        const last = cuts[scene - 1];
        if (last !== undefined && t - last < .33) {
            const p = ease((t - last) / .33);
            ctx.fillStyle = rgb(accentAt(t), (1 - p) * .085);
            ctx.fillRect(96, 149, 1728 * (1 - p), 749);
            line([[96 + 1728 * p,150],[96 + 1728 * p,899]], rgb(accentAt(t),(1-p)*.55), 2);
        }
        chrome(t, caption);
    }

    window.DUR = DUR;
    window.render = render;
    const readiness = [
        document.fonts.load('700 50px "Unite Noto"').catch(() => []),
        ...Object.values(art).map(image => image.decode()),
    ];
    Promise.all(readiness).then(() => {
        render(0);
        document.querySelector('#loading').hidden = true;
        window.READY = true;
        window.dispatchEvent(new Event('unite-ready'));
    });
})();
