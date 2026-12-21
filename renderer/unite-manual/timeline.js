/* 共用时钟。浏览器直接加载，Node 工具读取命名导出。 */
const UniteTimeline = (() => {
    const DUR = 88;
    const SHOTS = [
        { id: '接收到信号', t0: 0, t1: 7 },
        { id: 'unite企划', t0: 7, t1: 15 },
        { id: '桌面对话', t0: 15, t1: 30 },
        { id: '架构与信号路径', t0: 30, t1: 44 },
        { id: '已知缺陷', t0: 44, t1: 53 },
        { id: '鸣谢', t0: 53, t1: 62 },
        { id: '维护交接', t0: 62, t1: 79 },
        { id: '下载与开源', t0: 79, t1: DUR },
    ];
    const CUES = [
        { t0: 0.80, t1: 6.30, text: '小时候看特摄，总想朝屏幕喊一声。\\n万一里面有人回我呢？' },
        { t0: 7.65, t1: 14.50, text: '这里是unite企划。\\n我想用 AI 把特摄角色接到桌面上，和他们说两句话。' },
        { t0: 15.40, t1: 19.85, text: '你：艾克斯！融合吧！' },
        { t0: 20.95, t1: 24.85, text: '艾克斯：上吧！大地！' },
        { t0: 25.30, t1: 29.25, text: '……它真的回我了。小时候那一集，接到桌面上了。' },
        { t0: 30.50, t1: 35.50, text: 'Electron 管桌面壁纸和字幕。\\nNode 负责串起角色设定和对话。' },
        { t0: 35.90, t1: 43.60, text: '语音先变成文字，交给语言模型。\\n回复再分两路，一路出中文，一路合成日语语音。' },
        { t0: 44.40, t1: 52.50, text: '地球科技也有上限。内置本地模型看不了图，\\n推理时可能一直转圈。云端地址不填，还可能悄悄切回本地。' },
        { t0: 53.55, t1: 61.55, text: '框架参考了 B 站 UP 主自负的魔方的开源项目 my-neuro。\\n项目音源取自斜辉脉脉。谢谢两位！' },
        { t0: 62.25, t1: 69.00, text: '至于我本人……融合成功。我的日程也排满了。' },
        { t0: 69.10, t1: 75.20, text: '我目前由于事务繁忙，做好后就不再管理本项目，项目开源所以可随意改动' },
        { t0: 75.50, t1: 79.95, text: '当然了等我忙完这几个月，要是没人做我可就做了' },
        { t0: 80.20, t1: 85.65, text: '源码会放到 GitHub，网盘也会提供下载。\\n那我先去打卡了。信号给你留着。' },
    ].map(cue => ({ ...cue, text: cue.text.replace(/\\n/g, '\n') }));
    const EVENTS = {
        contact: 0.45, logo: 7.0, input: 15.8, reply: 20.95, fusion: 22.25,
        desktop: 26.2, architecture: 30.0, diagnostic: 44.0, credits: 53.0,
        handoff: 62.0, quote: 69.1, return: 75.5, release: 79.0, settle: 85.9,
    };
    const HOLDS = [[85.9, 88]];
    const DROPS = [];
    return { DUR, SHOTS, CUES, EVENTS, HOLDS, DROPS };
})();

if (typeof exports === 'object') {
    exports.DUR = UniteTimeline.DUR;
    exports.SHOTS = UniteTimeline.SHOTS;
    exports.CUES = UniteTimeline.CUES;
    exports.EVENTS = UniteTimeline.EVENTS;
    exports.HOLDS = UniteTimeline.HOLDS;
    exports.DROPS = UniteTimeline.DROPS;
}
