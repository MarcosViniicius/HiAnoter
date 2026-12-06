// =============================================================================
// JNI wrapper do whisper.cpp para o HiAnoter (Android).
//
// Lê o WAV 16 kHz mono (gerado pelo AudioTools.java) em janelas de 30 s —
// mantendo o uso de memória limitado mesmo em aulas de várias horas — e
// devolve os segmentos como JSON para o backend Python.
// =============================================================================

#include <jni.h>

#include <android/log.h>

#include <chrono>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <string>
#include <vector>

#include "whisper.h"

#define LOG_TAG "hianoter-whisper"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

namespace {

constexpr int   kSampleRate   = 16000;
constexpr float kWindowSecs   = 30.0f;
constexpr int   kWavHeaderMin = 44;

std::string json_escape(const std::string &in) {
    std::string out;
    out.reserve(in.size() + 8);
    for (unsigned char c : in) {
        switch (c) {
            case '"':  out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n";  break;
            case '\r': out += "\\r";  break;
            case '\t': out += "\\t";  break;
            default:
                if (c < 0x20) {
                    char buf[8];
                    snprintf(buf, sizeof(buf), "\\u%04x", c);
                    out += buf;
                } else {
                    out += static_cast<char>(c);
                }
        }
    }
    return out;
}

std::string trim(const std::string &s) {
    size_t start = s.find_first_not_of(" \t\r\n");
    if (start == std::string::npos) return "";
    size_t end = s.find_last_not_of(" \t\r\n");
    return s.substr(start, end - start + 1);
}

// Localiza o chunk "data" do WAV e valida que é PCM 16-bit mono.
struct WavInfo {
    bool ok = false;
    long dataOffset = 0;
    long dataBytes = 0;
    int  sampleRate = 0;
    int  channels = 0;
    int  bitsPerSample = 0;
};

bool read_exact(std::ifstream &f, char *buf, size_t n) {
    f.read(buf, static_cast<std::streamsize>(n));
    return f.good() || f.gcount() == static_cast<std::streamsize>(n);
}

WavInfo parse_wav(const std::string &path) {
    WavInfo info;
    std::ifstream f(path, std::ios::binary);
    if (!f.is_open()) return info;

    char riff[12];
    if (!read_exact(f, riff, 12)) return info;
    if (std::memcmp(riff, "RIFF", 4) != 0 || std::memcmp(riff + 8, "WAVE", 4) != 0) return info;

    while (f.good()) {
        char chunkHeader[8];
        if (!read_exact(f, chunkHeader, 8)) break;
        uint32_t chunkSize = 0;
        std::memcpy(&chunkSize, chunkHeader + 4, 4);
        const long chunkStart = static_cast<long>(f.tellg());
        if (std::memcmp(chunkHeader, "fmt ", 4) == 0) {
            char fmt[16] = {0};
            size_t toRead = chunkSize >= 16 ? 16 : chunkSize;
            if (!read_exact(f, fmt, toRead)) return info;
            uint16_t audioFormat = 0, channels = 0, bits = 0;
            uint32_t rate = 0;
            std::memcpy(&audioFormat, fmt, 2);
            std::memcpy(&channels, fmt + 2, 2);
            std::memcpy(&rate, fmt + 4, 4);
            std::memcpy(&bits, fmt + 14, 2);
            if (audioFormat != 1) return info; // somente PCM
            info.channels = channels;
            info.sampleRate = static_cast<int>(rate);
            info.bitsPerSample = bits;
        } else if (std::memcmp(chunkHeader, "data", 4) == 0) {
            info.dataOffset = chunkStart;
            info.dataBytes = chunkSize;
            info.ok = info.sampleRate == kSampleRate && info.channels == 1 && info.bitsPerSample == 16;
            return info;
        }
        f.seekg(chunkStart + chunkSize + (chunkSize & 1));
    }
    return info;
}

// The Java worker reads this per-job buffer without a callback from whisper.cpp.
int32_t *progress_address(JNIEnv *env, jobject buffer) {
    if (!buffer || env->GetDirectBufferCapacity(buffer) != 2 * sizeof(int32_t)) return nullptr;
    return static_cast<int32_t *>(env->GetDirectBufferAddress(buffer));
}

bool is_cancelled(const int32_t *progress) {
    return progress && __atomic_load_n(progress + 1, __ATOMIC_RELAXED) != 0;
}

bool read_java_string(JNIEnv *env, jstring input, std::string &value) {
    const char *chars = env->GetStringUTFChars(input, nullptr);
    if (!chars) return false;
    value.assign(chars);
    env->ReleaseStringUTFChars(input, chars);
    return true;
}

}  // namespace

extern "C" JNIEXPORT jint JNICALL
Java_com_hianoter_app_HianoterNative_nativeProgress(JNIEnv *env, jclass, jobject buffer) {
    const auto *progress = progress_address(env, buffer);
    return progress ? __atomic_load_n(progress, __ATOMIC_RELAXED) : 0;
}

extern "C" JNIEXPORT void JNICALL
Java_com_hianoter_app_HianoterNative_nativeCancel(JNIEnv *env, jclass, jobject buffer) {
    auto *progress = progress_address(env, buffer);
    if (progress) __atomic_store_n(progress + 1, 1, __ATOMIC_RELAXED);
}

extern "C" JNIEXPORT jbyteArray JNICALL
Java_com_hianoter_app_HianoterNative_nativeTranscribe(
        JNIEnv *env, jclass /*cls*/, jstring jWavPath, jstring jModelPath,
        jstring jLanguage, jstring jPrompt, jint jThreads, jobject jProgress) {

    std::string wavPath, modelPath, language, prompt;
    if (!read_java_string(env, jWavPath, wavPath)
            || !read_java_string(env, jModelPath, modelPath)
            || !read_java_string(env, jLanguage, language)
            || !read_java_string(env, jPrompt, prompt)) return nullptr;
    auto *progress = progress_address(env, jProgress);

    std::string result;
    whisper_context *ctx = nullptr;
    std::ifstream audio;

    do {
        if (is_cancelled(progress)) {
            result = "{\"error\":\"transcrição cancelada\"}";
            break;
        }
        WavInfo info = parse_wav(wavPath);
        if (!info.ok) {
            LOGE("WAV inválido (esperado PCM 16-bit mono 16 kHz): %s", wavPath.c_str());
            result = "{\"error\":\"wav inválido\",\"text\":\"\",\"duration\":0,\"segments\":[]}";
            break;
        }

        whisper_context_params cparams = whisper_context_default_params();
        cparams.use_gpu = false;
        ctx = whisper_init_from_file_with_params(modelPath.c_str(), cparams);
        if (ctx == nullptr) {
            LOGE("falha ao carregar o modelo: %s", modelPath.c_str());
            result = "{\"error\":\"modelo inválido\",\"text\":\"\",\"duration\":0,\"segments\":[]}";
            break;
        }

        const long totalSamples = info.dataBytes / 2;
        const long windowSamples = static_cast<long>(kWindowSecs * kSampleRate);
        const double duration = static_cast<double>(totalSamples) / kSampleRate;

        audio.open(wavPath, std::ios::binary);
        if (!audio.is_open()) {
            result = "{\"error\":\"audio inacessível\",\"text\":\"\",\"duration\":0,\"segments\":[]}";
            break;
        }

        std::vector<float> window(static_cast<size_t>(windowSamples));
        std::vector<int16_t> raw(static_cast<size_t>(windowSamples));

        std::string fullText;
        std::string segmentsJson;
        bool firstSegment = true;
        long processed = 0;

        while (processed < totalSamples) {
            const long chunk = std::min(windowSamples, totalSamples - processed);
            audio.seekg(info.dataOffset + processed * 2, std::ios::beg);
            audio.read(reinterpret_cast<char *>(raw.data()), chunk * 2);
            const long got = static_cast<long>(audio.gcount()) / 2;
            if (got != chunk) {
                result = "{\"error\":\"áudio incompleto durante a leitura\"}";
                break;
            }
            if (got < 100) {  // janela curta demais para o decoder
                processed += got;
                continue;
            }

            for (long i = 0; i < got; i++) {
                window[static_cast<size_t>(i)] = static_cast<float>(raw[static_cast<size_t>(i)]) / 32768.0f;
            }

            whisper_full_params wparams = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
            wparams.print_progress = false;
            wparams.print_realtime = false;
            wparams.print_timestamps = false;
            wparams.print_special = false;
            wparams.translate = false;
            wparams.single_segment = false;
            wparams.suppress_blank = true;
            wparams.suppress_nst = true;          // evita tokens de não-fala ([música], etc.)
            wparams.no_speech_thold = 0.6f;       // descarta janelas predominantemente silenciosas
            wparams.entropy_thold = 2.4f;         // corta alucinações de baixa compressão
            wparams.no_context = true;
            wparams.n_threads = jThreads > 0 ? jThreads : 4;
            wparams.language = language.empty() ? "auto" : language.c_str();
            wparams.initial_prompt = prompt.empty() ? nullptr : prompt.c_str();
            struct AbortState {
                std::chrono::steady_clock::time_point deadline;
                const int32_t *progress;
            } abortState{std::chrono::steady_clock::now() + std::chrono::minutes(5), progress};
            wparams.abort_callback_user_data = &abortState;
            wparams.abort_callback = [](void *data) {
                const auto *state = static_cast<AbortState *>(data);
                return is_cancelled(state->progress) || std::chrono::steady_clock::now() >= state->deadline;
            };

            const int code = whisper_full(ctx, wparams, window.data(), static_cast<int>(got));
            if (is_cancelled(progress)) {
                result = "{\"error\":\"transcrição cancelada\"}";
                break;
            }
            if (std::chrono::steady_clock::now() >= abortState.deadline) {
                result = "{\"error\":\"o motor local excedeu o tempo de espera\"}";
                break;
            }
            if (code != 0) {
                LOGE("whisper_full falhou na janela em %ld", processed);
                result = "{\"error\":\"o motor local falhou ao transcrever um trecho\"}";
                break;
            }

            const double windowOffsetSec = static_cast<double>(processed) / kSampleRate;
            const int nSegments = whisper_full_n_segments(ctx);
            for (int i = 0; i < nSegments; i++) {
                const char *text = whisper_full_get_segment_text(ctx, i);
                if (text == nullptr) continue;
                std::string piece = trim(text);
                if (piece.empty()) continue;
                // Whisper frequentemente inventa cumprimentos em silêncio/ruído fraco.
                if (whisper_full_get_segment_no_speech_prob(ctx, i) > 0.6f) continue;
                const double t0 = windowOffsetSec + whisper_full_get_segment_t0(ctx, i) / 100.0;
                const double t1 = windowOffsetSec + whisper_full_get_segment_t1(ctx, i) / 100.0;

                if (!firstSegment) segmentsJson += ",";
                firstSegment = false;
                segmentsJson += "{\"start\":" + std::to_string(t0) +
                                ",\"end\":" + std::to_string(t1) +
                                ",\"text\":\"" + json_escape(piece) + "\"}";

                if (!fullText.empty()) fullText += " ";
                fullText += piece;
            }

            processed += got;
            int pct = static_cast<int>(processed * 100 / std::max<long>(1, totalSamples));
            if (progress) __atomic_store_n(progress, 2 + static_cast<int>(pct * 0.97), __ATOMIC_RELAXED);
        }

        if (result.empty()) {
            result = "{\"text\":\"" + json_escape(fullText) + "\","
                     "\"duration\":" + std::to_string(duration) + ","
                     "\"segments\":[" + segmentsJson + "]}";
        }
    } while (false);

    if (ctx != nullptr) whisper_free(ctx);
    if (audio.is_open()) audio.close();

    const jsize length = static_cast<jsize>(result.size());
    jbyteArray utf8 = env->NewByteArray(length);
    if (utf8 != nullptr) env->SetByteArrayRegion(utf8, 0, length, reinterpret_cast<const jbyte *>(result.data()));
    return utf8;
}
