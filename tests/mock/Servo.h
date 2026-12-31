#pragma once
#include <cstdint>
void mock_servo_write(int pin, int micros);
class Servo {
  int pin_ = -1;
 public:
  void attach(int pin) { pin_ = pin; }
  void writeMicroseconds(int us) { mock_servo_write(pin_, us); }
};
