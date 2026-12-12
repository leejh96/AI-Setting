#!/bin/sh

usable_node() {
  [ -n "$1" ] && [ -f "$1" ] && [ -x "$1" ] &&
    "$1" -e 'if (+process.versions.node.split(".")[0] < 22) process.exit(1)' </dev/null >/dev/null 2>&1
}

find_node() {
  if [ -n "${AI_SETTING_NODE_BIN:-}" ]; then
    usable_node "$AI_SETTING_NODE_BIN" && printf '%s\n' "$AI_SETTING_NODE_BIN"
    return
  fi

  candidate=$(command -v node)
  if usable_node "$candidate"; then
    printf '%s\n' "$candidate"
    return
  fi
  [ "$(uname -s)" = Darwin ] || return 1

  nvm_dir=${NVM_DIR:-"$HOME/.nvm"}
  # Resolve only exact versions here. Leave aliases and ranges to nvm.
  if [ -f "$nvm_dir/alias/default" ] && [ -r "$nvm_dir/alias/default" ]; then
    version=$(awk 'NR == 1 && /^v?[0-9]+[.][0-9]+[.][0-9]+$/ { v = $0 } END { if (NR == 1) print v }' < "$nvm_dir/alias/default")
    candidate="$nvm_dir/versions/node/v${version#v}/bin/node"
    if [ -n "$version" ] && usable_node "$candidate"; then
      printf '%s\n' "$candidate"
      return
    fi
  fi
  for script in "$nvm_dir/nvm.sh" ${HOMEBREW_PREFIX:+"$HOMEBREW_PREFIX/opt/nvm/nvm.sh"} \
    /opt/homebrew/opt/nvm/nvm.sh /usr/local/opt/nvm/nvm.sh; do
    [ -r "$script" ] || continue
    candidate=$(
      export NVM_DIR="$nvm_dir"
      { . "$script" --no-use >/dev/null && nvm which default; } </dev/null 2>/dev/null
    )
    if usable_node "$candidate"; then
      printf '%s\n' "$candidate"
      return
    fi
  done
  for candidate in /opt/homebrew/bin/node /usr/local/bin/node; do
    if usable_node "$candidate"; then
      printf '%s\n' "$candidate"
      return
    fi
  done
  return 1
}

if ! node_bin=$(find_node); then
  printf '%s\n' 'Node.js 22 이상을 찾지 못했습니다. PATH, nvm 기본 버전 또는 AI_SETTING_NODE_BIN을 확인하세요.' >&2
  exit 1
fi

if [ "$#" -eq 0 ]; then
  printf '%s\n' "$node_bin"
else
  exec "$node_bin" "$@"
fi
