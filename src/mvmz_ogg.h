// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 Mateo M. Additional terms apply: see ADDITIONAL-TERMS.md.

#include <stddef.h>

// Decodes an Ogg Vorbis file into a 16-bit PCM WAV file, which each
// WebKit can decode. The WAV keeps the Vorbis comments, such as
// LOOPSTART, as "KEY=value" strings that end in a NUL, in a chunk
// named "vcmt". Returns a buffer that the caller frees, or NULL when
// the data is not Ogg Vorbis.
__attribute__((visibility("hidden")))
unsigned char *mvmz_ogg_to_wav(const unsigned char *ogg, size_t length, size_t *wavLength);
