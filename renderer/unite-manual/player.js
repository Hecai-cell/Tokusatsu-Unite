(() => {
    'use strict';
    const params = new URLSearchParams(location.search);
    const embedded = params.has('embed');
    if (params.has('w') && params.has('h') || params.has('render')) return;

    const { CUES, DUR, SHOTS } = UniteTimeline;
    const byId = id => document.getElementById(id);
    const play = byId('play'), seek = byId('seek'), clock = byId('clock');
    const captions = byId('subtitles');
    let position = 0, origin = 0, request = 0, playing = false;
    const format = time => {
        const seconds = Math.floor(time + .00001);
        return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
    };

    document.body.classList.add('player');
    seek.max = DUR;

    const destinations = embedded
        ? SHOTS.filter(shot => shot.t0 !== 7)
        : SHOTS;
    const chapterButtons = destinations.map(({ id, t0 }) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = id;
        button.addEventListener('click', () => jump(t0));
        byId('chapters').append(button);
        return button;
    });

    for (const cue of CUES) {
        const row = document.createElement('p');
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = format(cue.t0);
        button.setAttribute('aria-label', '跳到 ' + format(cue.t0));
        button.addEventListener('click', () => jump(cue.t0));
        row.append(button, cue.text.replaceAll('\n', ' '));
        byId('transcript').append(row);
    }

    function draw(time) {
        position = time;
        window.render(time);
        seek.value = time;
        clock.value = format(time) + ' / ' + format(DUR);
        const active = destinations.findLastIndex(shot => time >= shot.t0);
        chapterButtons.forEach((button, index) => {
            button.setAttribute('aria-current', String(index === active));
        });
    }

    function jump(time) {
        origin = performance.now() - time * 1000;
        draw(time);
    }

    function tick(now) {
        const time = Math.min(DUR, (now - origin) / 1000);
        draw(time);
        if (time < DUR) request = requestAnimationFrame(tick);
        else setPlaying(false);
    }

    function setPlaying(next) {
        playing = next;
        cancelAnimationFrame(request);
        play.textContent = next ? '暂停' : position >= DUR ? '重播' : '播放';
        play.setAttribute('aria-label', play.textContent);
        if (next) {
            jump(position >= DUR ? 0 : position);
            request = requestAnimationFrame(tick);
        }
    }

    seek.addEventListener('input', () => jump(Number(seek.value)));
    play.addEventListener('click', () => setPlaying(!playing));
    document.addEventListener('visibilitychange', () => {
        if (document.hidden && playing) setPlaying(false);
    });
    captions.addEventListener('click', () => {
        window.UniteShowCaptions = window.UniteShowCaptions === false;
        captions.setAttribute('aria-pressed', String(window.UniteShowCaptions));
        draw(position);
    });
    function ready() {
        draw(0.8);
        byId('controls').hidden = false;
    }
    if (window.READY) ready();
    else window.addEventListener('unite-ready', ready, { once: true });
})();
