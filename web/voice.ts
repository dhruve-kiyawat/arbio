type VoiceToken = { token: string; voiceId: string };
type Frame = { type: string; text?: string; audio?: string };

async function connect(
  kind: 'asr' | 'tts',
  setup: (credential: VoiceToken) => object,
): Promise<WebSocket> {
  const response = await fetch('/api/voice/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!response.ok)
    throw new Error('Voice is unavailable right now. You can still type your message.');
  const credential = (await response.json()) as VoiceToken;
  const url = new URL('wss://api.gradium.ai/api/speech/' + kind);
  url.searchParams.set('token', credential.token);
  const socket = new WebSocket(url);
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(fail, 12000);
    function fail() {
      clean();
      socket.close();
      reject(new Error('Could not connect to voice. Try again or type your message.'));
    }
    function clean() {
      clearTimeout(timeout);
      socket.removeEventListener('error', fail);
      socket.removeEventListener('close', fail);
      socket.removeEventListener('message', ready);
    }
    function ready(event: MessageEvent<string>) {
      const message = JSON.parse(event.data) as Frame;
      if (message.type === 'error') return fail();
      if (message.type === 'ready') {
        clean();
        resolve(socket);
      }
    }
    socket.addEventListener(
      'open',
      () =>
        socket.send(JSON.stringify({ type: 'setup', model_name: 'default', ...setup(credential) })),
      { once: true },
    );
    socket.addEventListener('message', ready);
    socket.addEventListener('error', fail);
    socket.addEventListener('close', fail);
  });
}

const microphoneWorklet = `
class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Int16Array(1920);
    this.index = 0;
    this.stopped = false;
    this.port.onmessage = () => {
      this.stopped = true;
      if (this.index) this.port.postMessage(this.samples.slice(0, this.index));
      this.port.postMessage(null);
    };
  }
  process(inputs) {
    if (this.stopped) return false;
    const channel = inputs[0][0];
    if (channel) for (const value of channel) {
      const clipped = Math.max(-1, Math.min(1, value));
      this.samples[this.index++] = clipped * (clipped < 0 ? 32768 : 32767);
      if (this.index === this.samples.length) {
        this.port.postMessage(this.samples);
        this.index = 0;
      }
    }
    return true;
  }
}
registerProcessor('relay-pcm', PcmCapture);
`;

/** Stop closes the microphone, drains the last audio frame and delivers final transcript updates. */
export async function startDictation(
  onTranscript: (transcript: string) => void,
  onError: (message: string) => void,
  onDone: () => void = () => {},
): Promise<() => void> {
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
    throw new Error(
      'Microphone access requires HTTPS or localhost. You can type your message here.',
    );
  }
  const sound = new AudioContext({ sampleRate: 24000 });
  let mic: MediaStream | undefined;
  let socket: WebSocket | undefined;
  let processor: AudioWorkletNode | undefined;
  let ending = false;
  let finished = false;
  let drainTimeout = 0;
  let recordingTimeout = 0;

  function releaseMic() {
    mic?.getTracks().forEach((track) => track.stop());
    processor?.disconnect();
    if (sound.state !== 'closed') void sound.close().catch(() => {});
  }
  function finish() {
    if (finished) return;
    finished = true;
    clearTimeout(drainTimeout);
    clearTimeout(recordingTimeout);
    releaseMic();
    socket?.close();
    onDone();
  }
  function stop() {
    if (ending || finished) return;
    ending = true;
    mic?.getTracks().forEach((track) => track.stop());
    processor?.port.postMessage('flush');
    drainTimeout = window.setTimeout(finish, 5000);
  }

  try {
    await sound.resume();
    if (!sound.audioWorklet)
      throw new Error('This browser cannot record live audio. You can type your message here.');
    mic = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true },
    });
    const source = sound.createMediaStreamSource(mic);
    const workletUrl = URL.createObjectURL(
      new Blob([microphoneWorklet], { type: 'text/javascript' }),
    );
    try {
      await sound.audioWorklet.addModule(workletUrl);
    } finally {
      URL.revokeObjectURL(workletUrl);
    }
    socket = await connect('asr', () => ({ input_format: 'pcm_24000' }));
    let transcript = '';
    socket.onmessage = ({ data }: MessageEvent<string>) => {
      const frame: Frame = JSON.parse(data);
      if (frame.type === 'text' && frame.text) {
        transcript = (transcript + ' ' + frame.text.trim()).trim();
        onTranscript(transcript);
      }
      if (frame.type === 'end_of_stream') finish();
      if (frame.type === 'error') {
        onError('Voice was interrupted. You can edit and send the transcript.');
        finish();
      }
    };
    socket.onclose = () => {
      if (!ending && !finished)
        onError('Voice disconnected. You can edit and send the transcript.');
      finish();
    };
    processor = new AudioWorkletNode(sound, 'relay-pcm');
    processor.port.onmessage = ({ data }: MessageEvent<Int16Array | null>) => {
      if (!socket || socket.readyState !== WebSocket.OPEN) return;
      if (data === null) {
        socket.send(JSON.stringify({ type: 'end_of_stream' }));
        releaseMic();
        return;
      }
      const audio = btoa(
        String.fromCharCode(...new Uint8Array(data.buffer, data.byteOffset, data.byteLength)),
      );
      socket.send(JSON.stringify({ type: 'audio', audio }));
    };
    source.connect(processor);
    processor.connect(sound.destination);
    recordingTimeout = window.setTimeout(stop, 90000);
    return stop;
  } catch (error) {
    finish();
    throw error;
  }
}

/** Stream synthesized PCM to the device as audio chunks arrive. */
export async function speak(
  text: string,
  onError: (message: string) => void = () => {},
  onDone: () => void = () => {},
): Promise<() => void> {
  const sound = new AudioContext();
  let socket: WebSocket | undefined;
  let timeout = 0;
  let ended = false;
  let finished = false;
  const stop = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    socket?.close();
    if (sound.state !== 'closed') void sound.close().catch(() => {});
    onDone();
  };
  try {
    await sound.resume();
    socket = await connect('tts', ({ voiceId }) => ({ voice_id: voiceId, output_format: 'pcm' }));
    let nextAt = sound.currentTime;
    socket.onmessage = ({ data }: MessageEvent<string>) => {
      const frame: Frame = JSON.parse(data);
      if (frame.type === 'audio' && frame.audio) {
        const bytes = Uint8Array.from(atob(frame.audio), (c) => c.charCodeAt(0));
        const samples = new DataView(bytes.buffer);
        const length = Math.floor(bytes.length / 2);
        if (!length || finished) return;
        const buffer = sound.createBuffer(1, length, 48000);
        const channel = buffer.getChannelData(0);
        for (let i = 0; i < length; i++) channel[i] = samples.getInt16(i * 2, true) / 32768;
        const node = sound.createBufferSource();
        node.buffer = buffer;
        node.connect(sound.destination);
        nextAt = Math.max(nextAt, sound.currentTime + 0.015);
        node.start(nextAt);
        nextAt += buffer.duration;
      }
      if (frame.type === 'end_of_stream') {
        ended = true;
        socket?.close();
        clearTimeout(timeout);
        timeout = window.setTimeout(stop, Math.max(0, (nextAt - sound.currentTime) * 1000) + 100);
      }
      if (frame.type === 'error') {
        onError('Playback was interrupted. The full reply is available in the conversation.');
        stop();
      }
    };
    socket.onclose = () => {
      if (!ended && !finished) {
        onError('Playback disconnected. The full reply is available in the conversation.');
        stop();
      }
    };
    timeout = window.setTimeout(stop, 120000);
    socket.send(JSON.stringify({ type: 'text', text }));
    socket.send(JSON.stringify({ type: 'end_of_stream' }));
    return stop;
  } catch (error) {
    stop();
    throw error;
  }
}
