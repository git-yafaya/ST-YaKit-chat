#!/bin/sh
# 局部接触表：每秒 2 张、5×6 一页（一页 15 秒），只拼要看的那一段。用法：scripts/sheet.sh out/video.mp4 [开始秒] [时长秒]
set -eu
input="$1"
start="${2:-0}"
duration="${3:-15}"
# Remotion 自带的 ffmpeg 写不了图片，用 Homebrew 的
ffmpeg="${FFMPEG:-/opt/homebrew/bin/ffmpeg}"
name="$(basename "$input" .mp4)-${start}s"
mkdir -p out/sheets
"$ffmpeg" -v error -y -ss "$start" -t "$duration" -i "$input" -vf "fps=2,scale=384:-1,tile=5x6" "out/sheets/$name-%02d.png"
ls out/sheets/"$name"-*.png
