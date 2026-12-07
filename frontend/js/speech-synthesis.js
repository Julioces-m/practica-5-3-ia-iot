export class AssistantSpeech {
  constructor(synth = globalThis.speechSynthesis, Utterance = globalThis.SpeechSynthesisUtterance) {
    Object.assign(this, {synth, Utterance});
    this.finish = null;
  }

  voices() {
    return this.synth?.getVoices().filter(voice => /^es\b/i.test(voice.lang)) || [];
  }

  speak(text, {enabled, voice, rate = 1, volume = 1}) {
    if (!enabled || !this.synth || !this.Utterance || volume === 0) return Promise.resolve();
    this.cancel();
    const utterance = new this.Utterance(text);
    const voices = this.voices();
    utterance.voice = (voice && voices.find(entry => entry.voiceURI === voice)) ||
      voices.find(entry => /^es-MX$/i.test(entry.lang)) || voices[0] || null;
    utterance.lang = utterance.voice?.lang || "es-MX";
    utterance.rate = rate;
    utterance.volume = volume;
    return new Promise(resolve => {
      const finish = () => {
        if (this.finish !== finish) return;
        clearTimeout(timer);
        this.finish = null;
        resolve();
      };
      const timer = setTimeout(() => {
        this.synth.cancel();
        finish();
      }, 12000);
      this.finish = finish;
      utterance.onend = finish;
      utterance.onerror = finish;
      try { this.synth.speak(utterance); } catch { finish(); }
    });
  }

  cancel() {
    if (!this.finish) return;
    this.synth.cancel();
    this.finish?.();
  }
}
