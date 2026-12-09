// skeleton/cpp/run_exec.cpp - Subprocess stdout -> SHIT Wire Frame (7-bit ASCII)
#include "../../codecs/cpp/shit_codec.hpp"
#include <cstdio>
#include <iostream>
#include <string>

#ifdef _WIN32
  #define POPEN  _popen
  #define PCLOSE _pclose
#else
  #define POPEN  popen
  #define PCLOSE pclose
#endif

int main(int argc, char** argv) {
    using namespace r21d::shit;

#ifdef _WIN32
    std::string cmd = (argc > 1) ? argv[1] : "cmd /c ver";
#else
    std::string cmd = (argc > 1) ? argv[1] : "uname -a";
#endif

    FILE* pipe = POPEN(cmd.c_str(), "r");
    if (!pipe) {
        std::cout << encode_row({"err", "popen_failed", "cmd", cmd}) << "\n";
        return 1;
    }

    std::string output;
    char chunk[4096];
    while (size_t got = std::fread(chunk, 1, sizeof(chunk), pipe)) {
        output.append(chunk, got);
    }
    int rc = PCLOSE(pipe);

    std::string wire = encode_directive("shit", {"codec", "kv"}, "6.9");
    wire.append(encode_row({"cmd", cmd}));
    wire.append(encode_row({"rc", std::to_string(rc)}));
    wire.append(encode_row({"stdout", output}));
    std::cout << wire << "\n";
    return 0;
}
