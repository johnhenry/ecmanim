ffmpeg -v error -f lavfi -i testsrc=d=2:s=64x36:r=10 -c:v libvpx-vp9 v.webm; ffmpeg -v error -f lavfi -i sine=d=3 b.wav; ffmpeg -v error -f lavfi -i sine=d=0.5 c.wav
t(){ echo "== $1"; ffmpeg -v error -i $1 -vn -f null - ; ffprobe -v error -show_entries format=duration -of csv=p=0 $1; }
ffmpeg -v error -i v.webm -i c.wav -filter_complex "[1:a]adelay=500:all=1[a]" -map 0:v -map "[a]" -c:v copy -c:a libopus o1.webm; t o1.webm
ffmpeg -v error -i v.webm -i b.wav -filter_complex "[1:a]adelay=500:all=1[a]" -map 0:v -map "[a]" -c:v copy -c:a libopus -t 2 o2.webm; t o2.webm
ffmpeg -v error -i v.webm -i b.wav -filter_complex "[1:a]adelay=500:all=1,apad,atrim=end=2[a]" -map 0:v -map "[a]" -c:v copy -c:a libopus o3.webm; t o3.webm
ffmpeg -v error -i v.webm -i b.wav -filter_complex "[1:a]adelay=500:all=1,apad=whole_dur=2[a]" -map 0:v -map "[a]" -c:v copy -c:a libopus -t 2 o4.webm; t o4.webm
