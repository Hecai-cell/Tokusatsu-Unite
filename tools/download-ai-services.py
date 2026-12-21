#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Tokusatsu Unite —— AI 服务包「在线按需下载 / 部署」脚本

参考 my-neuro（https://github.com/morettt/my-neuro）Batch_Download.py 的
「在线按需下载」思路：主程序安装包很小，AI 服务（ASR / TTS / BERT）按需下载。

本脚本支持两种模式：
  1. 在线下载模式：从指定的 URL 前缀逐卷下载分卷压缩包
  2. 本地解压模式：把已从 GitHub Release / 网盘下载好的分卷放同一目录，脚本自动合并解压

分卷说明（解压后得到 ai-services\\ 文件夹）：
  - full 完整版：14 卷，约 25 GB，含 CUDA，适合有 NVIDIA 独显的机器（GPU 加速）
  - cpu  轻量版：10 卷，约 18 GB，纯 CPU，无独显也能运行

环境要求：Python 3.8+（仅用标准库，无需 pip 安装任何东西）

用法示例：
  # 交互式（双击 bat 或直接运行，按提示操作）
  python download-ai-services.py

  # 在线下载完整版（把分卷上传到 GitHub Release / 可直链的网盘后）
  python download-ai-services.py --flavor full --base-url https://github.com/<你>/<repo>/releases/download/v1.0.0/

  # 本地分卷解压轻量版（分卷在 D:\\downloads 下）
  python download-ai-services.py --flavor cpu --local-dir D:\\downloads

  # 指定解压目标（默认 %APPDATA%\\tokusatsu-unite，一般无需指定）
  python download-ai-services.py --flavor full --local-dir D:\\downloads --target "D:\\custom\\dir"
"""

import os
import sys
import argparse
import subprocess
import time
import urllib.request
import urllib.error

# ─────────────────────────────────────────────
# 分卷定义
# ─────────────────────────────────────────────

VOLUMES = {
    "full": {
        "prefix": "TokusatsuUnite-AI-Full-1.0.0.7z",
        "count": 14,
        "desc": "完整版（含 CUDA，NVIDIA 独显 GPU 加速）",
        "size": "约 25 GB",
    },
    "cpu": {
        "prefix": "TokusatsuUnite-AI-CPU-1.0.0.7z",
        "count": 10,
        "desc": "轻量版（纯 CPU，无独显也能运行）",
        "size": "约 18 GB",
    },
}

# 解压后 ai-services\\ 里必须具备的关键文件（用于校验部署是否完整）
DEPLOY_MARKERS = [
    os.path.join("env", "python.exe"),
    os.path.join("full-hub", "asr_api.py"),
    os.path.join("full-hub", "omni_bert_api.py"),
    os.path.join("IndexTTS-Bundle", "app_api.py"),
]

SEVENZIP_URL = "https://www.7-zip.org/a/7zr.exe"
USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
MAX_RETRY = 3
RETRY_WAIT = 3


# ─────────────────────────────────────────────
# 工具函数
# ─────────────────────────────────────────────

def log(msg):
    print(msg, flush=True)


def volume_paths(flavor):
    """返回某版本全部分卷的文件名列表。"""
    info = VOLUMES[flavor]
    return [f"{info['prefix']}.{i:03d}" for i in range(1, info["count"] + 1)]


def detect_deployed(target):
    """检测 target\\ai-services 是否已部署完整。"""
    ai_dir = os.path.join(target, "ai-services")
    if not os.path.isdir(ai_dir):
        return False
    for marker in DEPLOY_MARKERS:
        if not os.path.exists(os.path.join(ai_dir, marker)):
            return False
    return True


def default_target_dir():
    """主程序 AI 服务默认部署位置：%APPDATA%\\tokusatsu-unite（userData）。"""
    appdata = os.environ.get("APPDATA") or os.path.expanduser("~")
    return os.path.join(appdata, "tokusatsu-unite")


def find_7z(script_dir):
    """按优先级查找可用的 7z 可执行文件：系统 7-Zip → 脚本旁 7zr.exe → 在线下载。"""
    candidates = [
        r"C:\Program Files\7-Zip\7z.exe",
        r"C:\Program Files (x86)\7-Zip\7z.exe",
    ]
    for p in candidates:
        if os.path.isfile(p):
            return p

    local_7zr = os.path.join(script_dir, "7zr.exe")
    if os.path.isfile(local_7zr):
        return local_7zr

    log("未找到系统 7-Zip，正在下载 7zr.exe（约 0.6MB）...")
    if _download_with_retry(SEVENZIP_URL, local_7zr):
        return local_7zr
    log("7zr.exe 下载失败，请手动安装 7-Zip：https://www.7-zip.org/")
    return None


def _download_with_retry(url, dest):
    for attempt in range(1, MAX_RETRY + 1):
        try:
            _download(url, dest)
            return True
        except Exception as e:
            log(f"  下载失败（{attempt}/{MAX_RETRY}）：{e}")
            if attempt < MAX_RETRY:
                time.sleep(RETRY_WAIT)
    return False


def _download(url, dest):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=60) as resp:
        total = int(resp.headers.get("Content-Length") or 0)
        done = 0
        with open(dest, "wb") as f:
            while True:
                chunk = resp.read(1024 * 1024)
                if not chunk:
                    break
                f.write(chunk)
                done += len(chunk)
                if total > 0:
                    pct = done * 100 // total
                    log(f"\r  进度 {done // (1024 * 1024)}MB / {total // (1024 * 1024)}MB ({pct}%)", end="")
        if total > 0:
            print()


def extract_first_volume(sevenz, first_volume, target):
    """解压分卷第一册（7z 会自动识别后续分卷并做 CRC 校验）。"""
    os.makedirs(target, exist_ok=True)
    cmd = [sevenz, "x", first_volume, f"-o{target}", "-y", "-bsp1"]
    log(f"  解压命令：{' '.join(cmd)}")
    result = subprocess.run(cmd)
    return result.returncode == 0


# ─────────────────────────────────────────────
# 交互输入
# ─────────────────────────────────────────────

def ask(prompt, default=None):
    if default is not None:
        prompt = f"{prompt} [{default}]"
    val = input(prompt + "：").strip()
    return val if val else default


def _guess_local_dir(script_dir, flavor):
    """自动探测分卷目录：优先脚本目录，其次脚本目录下的 AI-Full / AI-CPU 子目录。"""
    first = VOLUMES[flavor]['prefix'] + '.001'
    candidates = [script_dir]
    for sub in ('AI-Full', 'AI-CPU'):
        candidates.append(os.path.join(script_dir, sub))
    for c in candidates:
        if os.path.isfile(os.path.join(c, first)):
            return c
    sub = 'AI-Full' if flavor == 'full' else 'AI-CPU'
    p = os.path.join(script_dir, sub)
    return p if os.path.isdir(p) else script_dir


def interactive(script_dir):
    """无命令行参数时的交互式流程。"""
    print("=" * 60)
    print("Tokusatsu Unite —— AI 服务包下载 / 部署")
    print("=" * 60)

    # 版本
    print("\n请选择要部署的 AI 服务版本：")
    print("  1. 完整版（含 CUDA，约 25 GB）—— 有 NVIDIA 独显，GPU 加速")
    print("  2. 轻量版（纯 CPU，约 18 GB）—— 无独显 / 纯 CPU 运行")
    while True:
        choice = ask("请输入 1 或 2", "2").strip()
        if choice == "1":
            flavor = "full"
            break
        if choice == "2":
            flavor = "cpu"
            break
        print("  输入无效，请重新输入。")

    # 方式
    print("\n请选择获取方式：")
    print("  1. 在线下载（需要分卷的直链 URL）")
    print("  2. 本地解压（分卷已经下载到本地某个文件夹）")
    while True:
        mode = ask("请输入 1 或 2", "2").strip()
        if mode in ("1", "2"):
            break
        print("  输入无效，请重新输入。")

    base_url = None
    local_dir = None
    if mode == "1":
        base_url = ask("请输入分卷下载 URL 前缀（例如 https://github.com/<你>/<repo>/releases/download/v1.0.0）")
    else:
        local_dir = ask("请输入分卷所在文件夹路径", _guess_local_dir(script_dir, flavor))

    target = ask("请输入解压目标目录（留空=默认 %APPDATA%\\tokusatsu-unite）", default_target_dir())

    return flavor, base_url, local_dir, target


# ─────────────────────────────────────────────
# 主流程
# ─────────────────────────────────────────────

def main():
    script_dir = os.path.dirname(os.path.abspath(__file__))

    parser = argparse.ArgumentParser(description="Tokusatsu Unite AI 服务包下载 / 部署")
    parser.add_argument("--flavor", choices=["full", "cpu"], help="版本：full 完整版 / cpu 轻量版")
    parser.add_argument("--base-url", help="分卷下载 URL 前缀")
    parser.add_argument("--local-dir", help="已下载分卷所在的本地目录")
    parser.add_argument("--target", help="解压目标目录（默认 %%APPDATA%%\\tokusatsu-unite）")
    args = parser.parse_args()

    # 交互模式补全
    if args.flavor is None:
        flavor, base_url, local_dir, target = interactive(script_dir)
    else:
        flavor = args.flavor
        base_url = args.base_url
        local_dir = args.local_dir
        target = args.target or default_target_dir()

    info = VOLUMES[flavor]
    paths = volume_paths(flavor)
    target = os.path.abspath(target)

    log("")
    log(f"版本：{info['desc']}（{info['size']}，{len(paths)} 个分卷）")
    log(f"解压目标：{target}")

    # 已部署检测
    if detect_deployed(target):
        log("\n[OK] 检测到目标目录已存在完整的 ai-services，无需重复部署。")
        log(f"    位置：{os.path.join(target, 'ai-services')}")
        return

    # 准备分卷文件
    first_volume = None
    if base_url:
        base_url = base_url.rstrip("/")
        log(f"\n开始在线下载（源：{base_url}/）...")
        local_dir = script_dir
        for i, name in enumerate(paths, 1):
            dest = os.path.join(local_dir, name)
            if os.path.isfile(dest) and os.path.getsize(dest) > 0:
                log(f"[{i}/{len(paths)}] {name} 已存在，跳过")
            else:
                url = f"{base_url}/{name}"
                log(f"[{i}/{len(paths)}] 正在下载 {name} ...")
                if not _download_with_retry(url, dest):
                    log(f"\n[FAIL] {name} 下载失败，请检查网络或 URL 后重试。")
                    return
        first_volume = os.path.join(local_dir, paths[0])
    elif local_dir:
        local_dir = os.path.abspath(local_dir)
        log(f"\n校验本地分卷（目录：{local_dir}）...")
        missing = [n for n in paths if not os.path.isfile(os.path.join(local_dir, n))]
        if missing:
            log(f"[FAIL] 缺少以下分卷，请补齐后重试：")
            for n in missing:
                log(f"        {n}")
            return
        first_volume = os.path.join(local_dir, paths[0])
    else:
        log("[FAIL] 既未指定 --base-url 也未指定 --local-dir，无法继续。")
        return

    # 查找 7z 工具
    sevenz = find_7z(script_dir)
    if not sevenz:
        return

    # 解压
    log(f"\n开始解压（{len(paths)} 个分卷，首次解压可能需要几分钟到十几分钟）...")
    log("解压过程中请勿关闭窗口。")
    ok = extract_first_volume(sevenz, first_volume, target)
    if not ok:
        log("[FAIL] 解压失败：请确认分卷完整（7-Zip 校验不通过通常是分卷损坏或未下载完整）。")
        return

    # 解压后校验
    if detect_deployed(target):
        log("\n[OK] 部署完成！")
        log(f"    ai-services 已就绪：{os.path.join(target, 'ai-services')}")
    else:
        log("\n[WARN] 解压完成，但未检测到完整的关键文件，请人工检查。")

    log("")
    log("下一步：")
    log(f"  1. 确认 ai-services 文件夹位于：{os.path.join(target, 'ai-services')}")
    log("     即 %APPDATA%\\tokusatsu-unite\\ai-services\\（含 env、full-hub、IndexTTS-Bundle）")
    log("  2. 若解压到了别处，请手动把 ai-services 整个文件夹移动到 %APPDATA%\\tokusatsu-unite\\ 下")
    log("     （或点「设置 → AI 服务」→「打开 AI 服务目录」按钮查看正确位置）")
    log("  3. 重启应用，「设置 → AI 服务」页提示消失后即可一键启动本地服务")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        log("\n\n已取消。")
        sys.exit(1)
