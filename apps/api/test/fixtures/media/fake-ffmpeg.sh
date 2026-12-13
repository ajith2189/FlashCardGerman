#!/bin/sh
# Test double for ffmpeg: answers -version, otherwise swallows stdin and prints a tiny "MP3".
if [ "$1" = "-version" ]; then echo "fake ffmpeg"; exit 0; fi
cat >/dev/null
printf 'ID3\003\000\000\000\000\000\000converted-by-fake-ffmpeg'
