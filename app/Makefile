# Thin wrapper around build.sh. `make test` runs the headless self-test against the server on the usual port
# (attach only, when one runs); `make test-bundled` starts the bundled server on a spare port with a scratch home.
BIN := build/Real.app/Contents/MacOS/Real

.PHONY: build install dmg release run test test-bundled clean

build:
	./build.sh

install:
	./build.sh install

dmg:
	./build.sh dmg

release:
	./release.sh

run: build
	$(BIN)

test: build
	$(BIN) --self-test

test-bundled: build
	@scratch=$$(mktemp -d -t orbit-selftest) && cp ~/.config/contexts/contexts.json "$$scratch/" && \
	ORBIT_HOME="$$scratch" ORBIT_CONTEXTS_FILE="$$scratch/contexts.json" ORBIT_NO_AUTOSAVE=1 \
	  $(BIN) --self-test --port 47803; status=$$?; rm -rf "$$scratch"; exit $$status

clean:
	rm -rf build
