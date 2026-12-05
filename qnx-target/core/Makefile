# pulse-core build (same template as probe/Makefile).
#
#   source <path-to>/qnx800/qnxsdp-env.sh
#   make                    # x86_64 for QEMU      -> out/x86_64/pulse-core
#   make ARCH=aarch64le     # Raspberry Pi 5       -> out/aarch64le/pulse-core
#   make host-test          # no SDP needed: unit tests + schema check of the evidence writer
#   make clean
#
# Only source and this Makefile are committed. Never commit SDP headers, libraries or binaries.

ARCH    ?= x86_64
TARGET  := pulse-core
SRCS    := main.c task.c trace.c stats.c evidence.c
HDRS    := evidence.h stats.h task.h trace.h
OUT     := out/$(ARCH)

CC      := qcc
CFLAGS  := -Vgcc_nto$(ARCH) -std=gnu11 -O2 -Wall -Wextra
LDFLAGS := -Vgcc_nto$(ARCH)
LDLIBS  := -ltracelog

HOST_CC     ?= gcc
HOST_CFLAGS := -std=gnu11 -O2 -Wall -Wextra -Werror -fsanitize=address,undefined
HOST_OUT    := out/host
VALIDATE    := ../../contracts/tools/validate.py

.PHONY: all clean check-env host-test

all: check-env $(OUT)/$(TARGET)

check-env:
	@test -n "$$QNX_TARGET" || { echo "QNX_TARGET not set: source qnxsdp-env.sh first"; exit 1; }

$(OUT)/$(TARGET): $(SRCS) $(HDRS) | $(OUT)
	$(CC) $(CFLAGS) $(LDFLAGS) -o $@ $(SRCS) $(LDLIBS)

host-test: $(HOST_OUT)/test_host
	rm -rf $(HOST_OUT)/evidence && mkdir -p $(HOST_OUT)/evidence
	$(HOST_OUT)/test_host $(HOST_OUT)/evidence
	python3 $(VALIDATE) evidence $(HOST_OUT)/evidence/*.json

$(HOST_OUT)/test_host: test/test_host.c stats.c evidence.c stats.h evidence.h | $(HOST_OUT)
	$(HOST_CC) $(HOST_CFLAGS) -I. -o $@ test/test_host.c stats.c evidence.c

$(OUT) $(HOST_OUT):
	mkdir -p $@

clean:
	rm -rf out
