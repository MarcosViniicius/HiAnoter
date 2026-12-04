package com.hianoter.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.media.MediaRecorder;

import org.junit.Test;

public class RecordingDspTest {

    private static short[] sineWave(int sr, double freqHz, double amplitude, int samples) {
        short[] out = new short[samples];
        for (int i = 0; i < samples; i++) {
            double v = amplitude * Math.sin(2.0 * Math.PI * freqHz * i / sr);
            out[i] = (short) Math.round(v * 32767.0);
        }
        return out;
    }

    private static double rms(short[] data, int from) {
        double sum = 0.0;
        int count = data.length - from;
        for (int i = from; i < data.length; i++) {
            double x = data[i] / 32768.0;
            sum += x * x;
        }
        return Math.sqrt(sum / Math.max(1, count));
    }

    @Test
    public void noProfileEverUsesVoiceCommunicationAudioSource() {
        for (RecordingProfile profile : RecordingProfile.values()) {
            for (int source : profile.audioSources) {
                assertFalse(
                        "Profile " + profile.id + " must not use VOICE_COMMUNICATION",
                        source == MediaRecorder.AudioSource.VOICE_COMMUNICATION
                );
            }
        }
        assertEquals(RecordingProfile.CLASSROOM, RecordingProfile.fromId("unknown"));
        assertEquals(RecordingProfile.ECHO_ROOM, RecordingProfile.fromId("echo_room"));
        assertEquals(RecordingProfile.STUDIO, RecordingProfile.fromId("STUDIO"));
    }

    @Test
    public void classroomLiftsQuietDistantSpeechWithoutZeroing() {
        int sr = 48_000;
        RecordingDsp dsp = new RecordingDsp(RecordingProfile.CLASSROOM, sr);
        // Quiet distant voice (~ -36 dBFS at 1 kHz) processed over 2 seconds in 20ms blocks
        short[] quiet = sineWave(sr, 1000.0, 0.015, sr * 2);
        double inputRms = rms(quiet, sr);
        int lastMeter = 0;
        int block = 960;
        for (int off = 0; off < quiet.length; off += block) {
            short[] chunk = new short[Math.min(block, quiet.length - off)];
            System.arraycopy(quiet, off, chunk, 0, chunk.length);
            lastMeter = dsp.processBlock(chunk, chunk.length);
            System.arraycopy(chunk, 0, quiet, off, chunk.length);
        }
        double outputRms = rms(quiet, sr);
        assertTrue("Expected classroom profile to boost quiet speech", outputRms > inputRms * 2.5);
        assertTrue("Expected positive volume meter for quiet speech", lastMeter >= 45);
    }

    @Test
    public void veryQuietRoomToneIsNeverGatedToDigitalZero() {
        int sr = 48_000;
        RecordingDsp dsp = new RecordingDsp(RecordingProfile.CLASSROOM, sr);
        // Very quiet ambient speech/tone (~ -56 dBFS)
        short[] whisper = sineWave(sr, 700.0, 0.0016, sr);
        double before = rms(whisper, sr / 2);
        dsp.processBlock(whisper, whisper.length);
        double after = rms(whisper, sr / 2);
        assertTrue("DSP must never gate quiet signal to zero", after >= before * 0.8);
    }

    private static double toneMagnitude(short[] data, int from, int sr, double freqHz) {
        double cosSum = 0.0;
        double sinSum = 0.0;
        int n = data.length - from;
        for (int i = from; i < data.length; i++) {
            double x = data[i] / 32768.0;
            double angle = 2.0 * Math.PI * freqHz * i / sr;
            cosSum += x * Math.cos(angle);
            sinSum += x * Math.sin(angle);
        }
        return 2.0 * Math.hypot(cosSum, sinSum) / Math.max(1, n);
    }

    @Test
    public void echoRoomAttenuatesLowFrequencyBoomAndBoostsPresence() {
        int sr = 48_000;
        RecordingDsp dsp = new RecordingDsp(RecordingProfile.ECHO_ROOM, sr);
        // Combined signal: 50 Hz room rumble + 1 kHz voice reference + 3 kHz consonant presence
        short[] mix = new short[sr];
        for (int i = 0; i < mix.length; i++) {
            double v = 0.18 * Math.sin(2.0 * Math.PI * 50.0 * i / sr)
                    + 0.18 * Math.sin(2.0 * Math.PI * 1000.0 * i / sr)
                    + 0.18 * Math.sin(2.0 * Math.PI * 3000.0 * i / sr);
            mix[i] = (short) Math.round(v * 32767.0);
        }
        int block = 960;
        for (int off = 0; off < mix.length; off += block) {
            short[] chunk = new short[Math.min(block, mix.length - off)];
            System.arraycopy(mix, off, chunk, 0, chunk.length);
            dsp.processBlock(chunk, chunk.length);
            System.arraycopy(chunk, 0, mix, off, chunk.length);
        }
        double mag50 = toneMagnitude(mix, sr / 2, sr, 50.0);
        double mag1k = toneMagnitude(mix, sr / 2, sr, 1000.0);
        double mag3k = toneMagnitude(mix, sr / 2, sr, 3000.0);
        assertTrue("50 Hz rumble must be strongly attenuated relative to 1 kHz voice", mag50 < mag1k * 0.22);
        assertTrue("3 kHz consonant presence must be boosted relative to 1 kHz voice", mag3k > mag1k * 1.25);
    }

    @Test
    public void studioKeepsFlatGainAndSoftLimitsPeaks() {
        int sr = 48_000;
        RecordingDsp dsp = new RecordingDsp(RecordingProfile.STUDIO, sr);
        short[] mid = sineWave(sr, 1000.0, 0.20, sr / 2);
        double before = rms(mid, sr / 4);
        dsp.processBlock(mid, mid.length);
        double after = rms(mid, sr / 4);
        assertEquals("Studio should remain near unity gain", before, after, 0.02);

        double limited = RecordingDsp.softLimit(1.8);
        assertTrue("Soft limiter must cap peaks below 1.0", limited < 0.98 && limited > 0.90);
    }
}
