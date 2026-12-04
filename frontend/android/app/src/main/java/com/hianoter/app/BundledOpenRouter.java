package com.hianoter.app;

import android.util.Base64;
import android.util.Log;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

final class BundledOpenRouter {
    private BundledOpenRouter() {}

    static String apiKey() {
        if (BuildConfig.SPONSORED_OPENROUTER_KEY.isEmpty()) return "";
        try {
            // AES evita texto claro no pacote. O material de decifragem também viaja no APK.
            ByteBuffer payload = ByteBuffer.wrap(Base64.decode(BuildConfig.SPONSORED_OPENROUTER_KEY, Base64.DEFAULT));
            byte[] key = new byte[16];
            byte[] iv = new byte[12];
            payload.get(key).get(iv);
            byte[] ciphertext = new byte[payload.remaining()];
            payload.get(ciphertext);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
            return new String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | RuntimeException error) {
            Log.e("HiAnoter", "Não foi possível ler a configuração OpenRouter do pacote.");
            return "";
        }
    }
}
