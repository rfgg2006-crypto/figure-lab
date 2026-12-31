// Runs setup(), presses the button once, runs loop(), and prints every servo write as "ms pin micros".
#include <cstdio>
unsigned long mock_ms = 0;
int mock_button = 1;
void mock_servo_write(int pin, int micros) { std::printf("%lu %d %d\n", mock_ms, pin, micros); }
void setup();
void loop();
int main() {
  setup();
  std::printf("SETUP_DONE\n");
  loop();                // button up: nothing should play
  std::printf("IDLE_DONE\n");
  mock_button = 0;       // press
  loop();
  std::printf("SHOW_DONE\n");
  return 0;
}
