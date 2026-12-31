#pragma once
#define PROGMEM
#define pgm_read_word(addr) (*(const uint16_t*)(addr))
