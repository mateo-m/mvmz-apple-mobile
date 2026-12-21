// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 Mateo M. Additional terms apply: see ADDITIONAL-TERMS.md.

#include "mvmz_ogg.h"

#include <limits.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define STB_VORBIS_NO_STDIO
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Weverything"
#include "vendor/stb_vorbis.c"
#pragma clang diagnostic pop

static unsigned char *put32(unsigned char *p, uint32_t value) {
    p[0] = value;
    p[1] = value >> 8;
    p[2] = value >> 16;
    p[3] = value >> 24;
    return p + 4;
}

static unsigned char *put16(unsigned char *p, uint16_t value) {
    p[0] = value;
    p[1] = value >> 8;
    return p + 2;
}

static unsigned char *putTag(unsigned char *p, const char *tag) {
    memcpy(p, tag, 4);
    return p + 4;
}

unsigned char *mvmz_ogg_to_wav(const unsigned char *ogg, size_t length, size_t *wavLength) {
    if (length > INT_MAX) {
        return NULL;
    }
    int error = 0;
    stb_vorbis *vorbis = stb_vorbis_open_memory(ogg, (int)length, &error, NULL);
    if (!vorbis) {
        return NULL;
    }
    const stb_vorbis_info info = stb_vorbis_get_info(vorbis);
    const stb_vorbis_comment comment = stb_vorbis_get_comment(vorbis);
    const unsigned int channels = (unsigned int)info.channels;

    size_t commentSize = 0;
    for (int i = 0; i < comment.comment_list_length; i++) {
        commentSize += strlen(comment.comment_list[i]) + 1;
    }
    const size_t commentPadded = commentSize + (commentSize & 1);
    const size_t frames = stb_vorbis_stream_length_in_samples(vorbis);
    // The length in the header can be short of the real length, so the
    // buffer grows when the decoder gives more. The spare frame lets the
    // decoder report the end without a grow.
    size_t capacity = frames ? frames + 1 : info.sample_rate;
    short *samples = malloc(capacity * channels * sizeof(short));
    size_t decoded = 0;
    while (samples) {
        if (decoded == capacity) {
            capacity *= 2;
            short *grown = realloc(samples, capacity * channels * sizeof(short));
            if (!grown) {
                free(samples);
                samples = NULL;
                break;
            }
            samples = grown;
        }
        const size_t room = (capacity - decoded) * channels;
        const int got = stb_vorbis_get_samples_short_interleaved(
            vorbis, (int)channels, samples + decoded * channels, (int)(room < INT_MAX ? room : INT_MAX));
        if (got <= 0) {
            break;
        }
        decoded += (size_t)got;
    }

    const size_t dataSize = decoded * channels * sizeof(short);
    const size_t total = 12 + (8 + 16) + (8 + commentPadded) + (8 + dataSize);
    unsigned char *wav = samples && total <= UINT32_MAX ? malloc(total) : NULL;
    if (wav) {
        unsigned char *p = wav;
        p = putTag(p, "RIFF");
        p = put32(p, (uint32_t)(total - 8));
        p = putTag(p, "WAVE");
        p = putTag(p, "fmt ");
        p = put32(p, 16);
        p = put16(p, 1);
        p = put16(p, (uint16_t)channels);
        p = put32(p, info.sample_rate);
        p = put32(p, info.sample_rate * channels * sizeof(short));
        p = put16(p, (uint16_t)(channels * sizeof(short)));
        p = put16(p, 16);
        p = putTag(p, "vcmt");
        p = put32(p, (uint32_t)commentSize);
        for (int i = 0; i < comment.comment_list_length; i++) {
            const size_t size = strlen(comment.comment_list[i]) + 1;
            memcpy(p, comment.comment_list[i], size);
            p += size;
        }
        if (commentPadded != commentSize) {
            *p++ = 0;
        }
        p = putTag(p, "data");
        p = put32(p, (uint32_t)dataSize);
        // WAV is little-endian, as each Apple CPU is.
        memcpy(p, samples, dataSize);
        *wavLength = total;
    }
    free(samples);
    stb_vorbis_close(vorbis);
    return wav;
}
