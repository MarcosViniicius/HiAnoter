package com.hianoter.app;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.util.Arrays;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

@RunWith(AndroidJUnit4.class)
public class AudioToolsTest {
    @Test
    public void wavFallbackContainsOnlyTheRequestedWindow() throws Exception {
        File cache = InstrumentationRegistry.getInstrumentation().getTargetContext().getCacheDir();
        File source = File.createTempFile("window-", ".wav", cache);
        File blockedM4a = new File(cache, source.getName() + ".m4a");
        File wav = new File(cache, source.getName() + ".wav");
        try {
            AudioTools.WavWriter writer = new AudioTools.WavWriter(source.getPath(), 16_000, 1);
            try {
                short[] samples = new short[16_000];
                for (short level : new short[]{100, 200, 300}) {
                    Arrays.fill(samples, level);
                    writer.write(samples);
                }
            } finally {
                writer.close();
            }

            // A directory at the destination forces the AAC encoder to use the WAV fallback.
            assertTrue(blockedM4a.mkdir());
            assertEquals(wav.getAbsolutePath(), AudioTools.compressForApi(
                    source.getPath(), blockedM4a.getPath(), 1_000, 500, 32));
            byte[] bytes = Files.readAllBytes(wav.toPath());
            assertEquals(44 + 8_000 * 2, bytes.length);
            ByteBuffer output = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
            assertEquals(200, output.getShort(44));
            assertEquals(200, output.getShort(bytes.length - 2));
        } finally {
            source.delete();
            blockedM4a.delete();
            wav.delete();
        }
    }
}
