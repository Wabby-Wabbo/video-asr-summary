import sys, wave
import numpy as np
import sherpa_onnx

model = sys.argv[1]
tokens = sys.argv[2]
wav_path = sys.argv[3]
num_threads = int(sys.argv[4]) if len(sys.argv) > 4 else 3

recognizer = sherpa_onnx.OfflineRecognizer.from_sense_voice(
    model=model,
    tokens=tokens,
    num_threads=num_threads,
    use_itn=True,
    debug=False,
)

with wave.open(wav_path, 'rb') as f:
    sample_rate = f.getframerate()
    samples = f.readframes(f.getnframes())

samples = np.frombuffer(samples, dtype=np.int16).astype(np.float32) / 32768.0

CHUNK = sample_rate * 60
parts = []
for start in range(0, len(samples), CHUNK):
    chunk = samples[start:start + CHUNK]
    stream = recognizer.create_stream()
    stream.accept_waveform(sample_rate, chunk)
    recognizer.decode_stream(stream)
    t = start / sample_rate
    mm = int(t // 60)
    ss = int(t % 60)
    parts.append(f'[{mm:02d}:{ss:02d}] ' + stream.result.text)

print('\n'.join(parts))
