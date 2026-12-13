// Synthesized Swiggy/Zomato-style rising ding alert using Web Audio API
export function playNewOrderSound(): void {
  try {
    const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContext) return;
    const ctx = new AudioContext();

    const playTone = (
      startTime: number,
      frequency: number,
      duration: number,
      volume: number
    ) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.connect(gain);
      gain.connect(ctx.destination);

      // Triangle wave — bright and bell-like, not harsh
      osc.type = 'triangle';
      osc.frequency.value = frequency;

      // Sharp attack, natural decay — sounds like a bell/ding
      gain.gain.setValueAtTime(0, startTime);
      gain.gain.linearRampToValueAtTime(volume, startTime + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.01, startTime + duration);

      osc.start(startTime);
      osc.stop(startTime + duration);
    };

    const now = ctx.currentTime;

    // Swiggy/Zomato-style rising 4-note ding pattern
    // Each note rises in pitch and volume — builds urgency
    // Notes: C6 -> E6 -> G6 -> C7 (C major arpeggio going up)
    playTone(now, 1046.50, 0.25, 0.25); // C6 — soft start
    playTone(now + 0.20, 1318.51, 0.25, 0.30); // E6 — rising
    playTone(now + 0.40, 1567.98, 0.25, 0.35); // G6 — building
    playTone(now + 0.60, 2093.00, 0.40, 0.45); // C7 — peak, held longer

    // Second phrase — same pattern repeated slightly louder for emphasis
    playTone(now + 1.20, 1046.50, 0.25, 0.30); // C6
    playTone(now + 1.40, 1318.51, 0.25, 0.35); // E6
    playTone(now + 1.60, 1567.98, 0.25, 0.40); // G6
    playTone(now + 1.80, 2093.00, 0.40, 0.50); // C7 — louder peak

    // Auto-close context after sound finishes
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 3000);
  } catch {
    // Silently fail if audio not available
  }
}
