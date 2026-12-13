// Synthesized iPhone "Radar"-style alarm using Web Audio API for cross-platform zero-dependency alerts
export function playNewOrderSound(): void {
  try {
    const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContext) return;
    const ctx = new AudioContext();

    const playBeep = (startTime: number, frequency: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.type = 'square'; // Sharp, alarm-like tone
      osc.frequency.value = frequency;

      // Volume envelope — sharp attack, hold, sharp release
      gain.gain.setValueAtTime(0, startTime);
      gain.gain.linearRampToValueAtTime(0.3, startTime + 0.01);
      gain.gain.setValueAtTime(0.3, startTime + duration - 0.01);
      gain.gain.linearRampToValueAtTime(0, startTime + duration);

      osc.start(startTime);
      osc.stop(startTime + duration);
    };

    const now = ctx.currentTime;
    const freq = 1174.66; // D6 — high, piercing, alarm-like
    const beepDuration = 0.15;
    const beepGap = 0.1;
    const groupGap = 0.4;

    // Group 1: beep-beep-beep
    playBeep(now, freq, beepDuration);
    playBeep(now + beepDuration + beepGap, freq, beepDuration);
    playBeep(now + 2 * (beepDuration + beepGap), freq, beepDuration);

    // Group 2: beep-beep-beep (after pause)
    const group2Start = now + 3 * (beepDuration + beepGap) + groupGap;
    playBeep(group2Start, freq, beepDuration);
    playBeep(group2Start + beepDuration + beepGap, freq, beepDuration);
    playBeep(group2Start + 2 * (beepDuration + beepGap), freq, beepDuration);

    // Auto-close context after sound finishes
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 2500);
  } catch {
    // Silently fail if audio not available
  }
}
