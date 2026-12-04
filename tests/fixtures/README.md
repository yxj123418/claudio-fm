# 本地合成音频夹具

`tts-tone.mp3` 是本项目测试用的 440 Hz、3 秒单声道正弦波，无人声、无第三方音乐素材。由现有 FFmpeg 合成，测试不需要安装 FFmpeg，文件不随应用分发。

生成命令：`ffmpeg -f lavfi -i sine=frequency=440:duration=3:sample_rate=44100 -ac 1 -b:a 64k -write_xing 0 -map_metadata -1 tts-tone.mp3`
