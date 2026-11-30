# CMake do bridge nativo do HiAnoter (whisper.cpp embarcado).
# O código-fonte do whisper.cpp é baixado e fixado pela tarefa Gradle
# "fetchWhisperCpp" (ver app/build.gradle) — nada é versionado no repositório.

cmake_minimum_required(VERSION 3.22.1)
project(hianoter_whisper C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

if(NOT DEFINED WHISPER_DIR)
    message(FATAL_ERROR "WHISPER_DIR não foi definido pelo Gradle.")
endif()

# Desliga partes do whisper.cpp que não usamos no app.
set(WHISPER_BUILD_TESTS     OFF CACHE BOOL "" FORCE)
set(WHISPER_BUILD_EXAMPLES  OFF CACHE BOOL "" FORCE)
set(WHISPER_BUILD_SERVER    OFF CACHE BOOL "" FORCE)
set(GGML_OPENMP             OFF CACHE BOOL "" FORCE)
set(GGML_BUILD_TESTS        OFF CACHE BOOL "" FORCE)
# Nota: GGML_CPU_ALL_VARIANTS (aceleração dotprod/i8mm por variante de CPU) exige
# GGML_BACKEND_DL + `.so` dinâmicos — fica como melhoria futura.
# (FORCE explícito para sobrepor cache antigo de builds anteriores.)
set(GGML_CPU_ALL_VARIANTS   OFF CACHE BOOL "" FORCE)

add_subdirectory(${WHISPER_DIR} ${CMAKE_CURRENT_BINARY_DIR}/whisper EXCLUDE_FROM_ALL)

add_library(hianoter_whisper SHARED hianoter_whisper.cpp)
target_link_libraries(hianoter_whisper PRIVATE whisper)

# liblog (__android_log_print) para o diagnóstico no logcat.
find_library(log-lib log)
target_link_libraries(hianoter_whisper PRIVATE ${log-lib})

# Alinhamento de 16 KB (requisito do Google Play para apps com libs nativas).
target_link_options(hianoter_whisper PRIVATE "-Wl,-z,max-page-size=16384")

target_compile_options(hianoter_whisper PRIVATE -O3 -fexceptions -frtti)
