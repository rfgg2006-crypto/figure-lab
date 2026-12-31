// Test double for the Arduino core: a fake clock and pins, so the exported sketch runs on a PC.
#pragma once
#include <cstdint>
#include <cstdio>
#define INPUT_PULLUP 2
#define LOW 0
#define HIGH 1
extern unsigned long mock_ms;
extern int mock_button;
inline unsigned long millis() { return mock_ms++; }  // time moves 1 ms every time the sketch looks
inline void delay(unsigned long ms) { mock_ms += ms; }
inline void pinMode(uint8_t, uint8_t) {}
inline int digitalRead(uint8_t) { return mock_button; }
