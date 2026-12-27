#!/bin/sh
set -eu
cd "$(dirname "$0")"
dir=build/speech
mkdir -p "$dir"
archive="$dir/sherpa-onnx-1.12.31.aar"
checksum=dceb3df5037f2bc581d0f8cad8dd31a65eea73f5940f52795e86cdbeb753f4bc
if [ ! -f "$archive" ]; then
  curl -fsSL --retry 2 --max-time 600 -o "$archive.part" \
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.12.31/sherpa-onnx-1.12.31.aar"
  printf '%s  %s\n' "$checksum" "$archive.part" | shasum -a 256 -c -
  mv "$archive.part" "$archive"
fi
printf '%s  %s\n' "$checksum" "$archive" | shasum -a 256 -c -
