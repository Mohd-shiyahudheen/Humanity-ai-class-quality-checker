#!/usr/bin/env bash
# Build synthetic class recordings for tests. Voices come from espeak-ng; no real data is used.
# Usage: bash scripts/make-fixtures.sh [long]
set -euo pipefail
OUT="${FIXTURES_DIR:-$(dirname "$0")/../.fixtures}"
mkdir -p "$OUT"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
FF=(ffmpeg -nostdin -hide_banner -loglevel error -y)

# say <file> <teacher|student> <text>
say() {
  local voice="en-us+m3" pitch=45 speed=150
  if [ "$2" = student ]; then voice="en-us+f4"; pitch=85; speed=165; fi
  espeak-ng -v "$voice" -p "$pitch" -s "$speed" -w "$1" "$3"
}
silence() { "${FF[@]}" -f lavfi -i "anullsrc=r=22050:cl=mono" -t "$2" "$1"; }

# build_class <name> <script-file> ; script lines: "<role>|<text>" or "pause|<seconds>"
build_class() {
  local name="$1" script="$2" i=0 list="$TMP/$1.list"
  : > "$list"
  while IFS='|' read -r role text; do
    [ -z "$role" ] && continue
    i=$((i + 1))
    local f="$TMP/$name-$i.wav"
    if [ "$role" = pause ]; then silence "$f" "$text"; else say "$f" "$role" "$text"; fi
    "${FF[@]}" -i "$f" -ar 22050 -ac 1 "$f.norm.wav"
    echo "file '$f.norm.wav'" >> "$list"
    silence "$TMP/$name-$i-gap.wav" 0.8
    echo "file '$TMP/$name-$i-gap.wav'" >> "$list"
  done < "$script"
  "${FF[@]}" -f concat -safe 0 -i "$list" -c copy "$TMP/$name.wav"
}

cat > "$TMP/good.txt" <<'EOF'
teacher|Good morning everyone! Today we are going to learn about fractions. By the end of class you will be able to compare two fractions.
teacher|Let's start with a question. If I cut a pizza into four equal pieces and eat one, what part of the pizza did I eat?
student|One fourth!
teacher|Excellent, Maya. You said one fourth because the pizza had four equal parts and I ate one of them. That is exactly right.
teacher|Now, why do you think the pieces have to be equal? Arjun, what do you think?
student|Because otherwise some pieces are bigger.
teacher|Great thinking. If the pieces are different sizes, one piece is not really one fourth. Look at the screen. Which shape is split into equal parts?
student|The blue circle.
teacher|Yes! Can everyone show me a thumbs up if that makes sense? Let me check. Sam, how many parts are in the green square?
student|Three.
teacher|Close, let's count together. One, two, three, four. So there are four parts. Good try, counting carefully is the trick.
pause|20
teacher|Okay, time is up. You worked quietly on the worksheet. Who wants to share their answer for question two?
student|Two eighths is the same as one fourth.
teacher|Wonderful explanation. You noticed both fractions cover the same amount. Let's recap. Today we learned what a fraction is, why parts must be equal, and how to compare fractions.
teacher|What is one thing you learned today? Tell me in one sentence.
student|Equal parts make fractions.
teacher|Perfect summary. Great work everyone, see you next week!
EOF

cat > "$TMP/poor.txt" <<'EOF'
teacher|Okay so fractions. A fraction is a number that is a part of a whole. The top number is the numerator and the bottom number is the denominator.
pause|25
teacher|So the denominator tells you how many parts. And the numerator tells you how many you have. That is it basically. Then you can compare them by making the denominators the same.
pause|30
teacher|Wait, my screen is not working. Hold on. Can you see my screen? Okay whatever, let's just continue.
teacher|So two over four equals one over two. And three over six equals one over two. And four over eight equals one over two. Just remember that.
pause|35
teacher|Okay, do the worksheet at home. That's all for today. Bye.
EOF

echo "building classes"
build_class good "$TMP/good.txt"
build_class poor "$TMP/poor.txt"

# Good class: clean audio, slides change every 15 s.
"${FF[@]}" -i "$TMP/good.wav" -f lavfi -i "testsrc2=s=640x360:r=5" \
  -vf "hue=h='floor(t/15)*60'" -shortest -c:v libx264 -preset ultrafast -crf 32 -c:a aac -b:a 64k "$OUT/class_good.mp4"
# Poor class: background noise mixed in, mostly frozen frame.
"${FF[@]}" -i "$TMP/poor.wav" -f lavfi -i "anoisesrc=c=pink:a=0.04:r=22050" -f lavfi -i "color=c=gray:s=640x360:r=5" \
  -filter_complex "[0:a][1:a]amix=inputs=2:duration=first:normalize=0[a]" -map 2:v -map "[a]" \
  -shortest -c:v libx264 -preset ultrafast -crf 32 -c:a aac -b:a 64k "$OUT/class_poor.mp4"
# Same good class but 12 dB quieter: loudness must not change the assessment.
"${FF[@]}" -i "$OUT/class_good.mp4" -c:v copy -af "volume=-12dB" -c:a aac -b:a 64k "$OUT/class_good_quiet.mp4"

echo "building edge cases"
"${FF[@]}" -f lavfi -i "anullsrc=r=16000:cl=mono" -f lavfi -i "color=c=black:s=320x240:r=5" -t 90 -c:v libx264 -preset ultrafast -c:a aac "$OUT/silent.mp4"
"${FF[@]}" -f lavfi -i "anoisesrc=c=brown:a=0.002:r=16000" -f lavfi -i "color=c=white:s=320x240:r=5" -t 90 -c:v libx264 -preset ultrafast -c:a aac "$OUT/no_speech.mp4"
"${FF[@]}" -i "$OUT/class_good.mp4" -t 10 -c copy "$OUT/too_short.mp4"
"${FF[@]}" -i "$TMP/good.wav" -c:a aac -b:a 64k "$OUT/audio_only.m4a"
"${FF[@]}" -i "$OUT/class_good.mp4" -an -c:v copy "$OUT/video_no_audio.mp4"
head -c 200000 /dev/urandom > "$OUT/corrupt.mp4"

if [ "${1:-}" = long ]; then
  echo "building 60-minute class"
  "${FF[@]}" -stream_loop -1 -i "$OUT/class_good.mp4" -t 3600 -c copy "$OUT/long_60min.mp4"
fi
ls -la "$OUT"
