import * as Tone from 'tone';

export const duration = 4;
export const sampleRate = 44100;
export const channels = 2;

// Called inside Tone.Offline. Schedule notes using audio-clock seconds.
export default function compose() {
  const synth = new Tone.PolySynth(Tone.Synth, {
    oscillator: {type: 'sine'},
    envelope: {attack: 0.02, decay: 0.2, sustain: 0.25, release: 0.6},
    volume: -12,
  }).toDestination();
  ['C4', 'E4', 'G4', 'B4', 'G4', 'E4'].forEach((note, index) => {
    synth.triggerAttackRelease(note, 0.35, index * 0.5);
  });
}
