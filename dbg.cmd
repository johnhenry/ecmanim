mkdir -p dbg-out; node --no-warnings zz-pic.mjs; find . -name 'pic*' -not -path './node_modules/*'
