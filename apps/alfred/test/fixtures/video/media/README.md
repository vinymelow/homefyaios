# Fixtures de vídeo do M5

Arquivos pequenos (≈ 16 KB) para testar a sonda de MP4 (`apps/alfred/src/creatives/mp4.ts`) e dar à falsa do provedor de vídeo
(`connectors/video/fake`) um arquivo de verdade. O `ffprobe` é a verdade de cada um (as expectativas estão em `mp4.test.ts`).
Todos têm 540×960 (9:16), 2 quadros por segundo, cor sólida, H.264 baseline e, quando há áudio, AAC mono mudo.

| Arquivo                  | O que é                                                          |
| ------------------------ | ---------------------------------------------------------------- |
| `ok-9x16-8s.mp4`         | vertical, 8 s, com áudio, `moov` na frente (é o modelo da falsa) |
| `landscape-8s.mp4`       | horizontal 960×540                                               |
| `silent-9x16-8s.mp4`     | vertical, 8 s, sem áudio                                         |
| `moov-last-9x16-8s.mp4`  | vertical, com o `moov` depois do `mdat` (sem `faststart`)        |
| `fragmented-9x16-8s.mp4` | MP4 fragmentado (`moof`): o `mvhd` não leva a duração            |
| `short-9x16-1s.mp4`      | vertical, 1 s                                                    |
| `rotated-9x16-8s.mp4`    | guardado em 960×540 e girado 90° pela matriz: exibido em 540×960 |
| `notmp4.webm`            | um WebM (não é MP4)                                              |

Como foram feitos (ffmpeg 6, `libx264`, `aac`), a partir da pasta `media/`:

```sh
V9="-f lavfi -i color=c=0x2a6df4:s=540x960:r=2:d=8";  V16="-f lavfi -i color=c=0x2a6df4:s=960x540:r=2:d=8"
A="-f lavfi -i anullsrc=r=22050:cl=mono"
ENC="-c:v libx264 -profile:v baseline -pix_fmt yuv420p -g 2 -crf 38 -preset veryslow"
AENC="-c:a aac -b:a 8k -ar 22050 -ac 1"
ffmpeg -y $V9 $A -t 8 $ENC $AENC -shortest -movflags +faststart ok-9x16-8s.mp4
ffmpeg -y $V16 $A -t 8 $ENC $AENC -shortest -movflags +faststart landscape-8s.mp4
ffmpeg -y $V9 -t 8 $ENC -an -movflags +faststart silent-9x16-8s.mp4
ffmpeg -y $V9 $A -t 8 $ENC $AENC -shortest moov-last-9x16-8s.mp4
ffmpeg -y $V9 $A -t 8 $ENC $AENC -shortest -movflags frag_keyframe+empty_moov fragmented-9x16-8s.mp4
ffmpeg -y $V9 $A -t 1 $ENC $AENC -shortest -movflags +faststart short-9x16-1s.mp4
ffmpeg -y $V16 $A -t 8 $ENC $AENC -shortest -movflags +faststart rotated.tmp.mp4
ffmpeg -y -display_rotation 90 -i rotated.tmp.mp4 -c copy -movflags +faststart rotated-9x16-8s.mp4 && rm rotated.tmp.mp4
ffmpeg -y $V9 -t 2 -c:v libvpx -b:v 50k -an notmp4.webm
```

Os testes não dependem do ffmpeg: usam estes arquivos já gerados.
