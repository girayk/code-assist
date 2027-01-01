#!/usr/bin/env bash
# Run explicitly on Linux with user namespaces and bubblewrap. No host config writes.
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp"/{project/app/items,project/.code-assist,admin,owner,home}
chmod 700 "$tmp/owner"
echo '{"enabled":true,"documentation":false}' > "$tmp/project/.code-assist/config.json"
echo '{"dependencies":{"next":"^16"}}' > "$tmp/project/package.json"
echo '{"packages":{"node_modules/next":{"version":"16.5.2"}}}' > "$tmp/project/package-lock.json"
echo 'export default function Page(){}' > "$tmp/project/app/items/page.tsx"
mkdir "$tmp/project/app/second"
cp "$tmp/project/app/items/page.tsx" "$tmp/project/app/second/page.tsx"
box=(unshare -Urn bwrap --unshare-pid --unshare-ipc --ro-bind /usr /usr --symlink usr/lib /lib --symlink usr/lib64 /lib64 --dev /dev --proc /proc --tmpfs /tmp --clearenv --setenv HOME /home/user --setenv PATH /runtime:/usr/bin --ro-bind "$(command -v node)" /runtime/node --ro-bind "$PWD/plugins/claude" /plugin --bind "$tmp/project" /project --bind "$tmp/home" /home/user --ro-bind "$tmp/admin" /etc/claude-code --bind "$tmp/owner" /var/lib/code-assist-owner --chdir /project)
cli=(/runtime/node /plugin/dist/cli.cjs)
run(){ "${box[@]}" "${cli[@]}" "$@"; }
key=npm/next/v16#NEXT-APP-001
if run policy rule "$key" ignore; then exit 1; fi
run policy profile > "$tmp/admin/managed-settings.json"
printf '{"project":"/project","verifiedManualHost":"2.1.358","cli":"%s"}' "$(sha256sum plugins/claude/dist/cli.cjs | cut -d' ' -f1)" > "$tmp/admin/code-assist.json"
run policy enroll
for choice in ignore accept default ask; do
  run policy rule "$key" "$choice"
  run policy rule "$key" | grep -F '"effective":'
done
# Model only the filesystem restrictions here. Never claim it exercises native prompts.
if "${box[@]}" --ro-bind "$tmp/owner" /var/lib/code-assist-owner --ro-bind "$tmp/project/.code-assist" /project/.code-assist --setenv CLAUDE_PLUGIN_DATA /tmp /usr/bin/bash -c 'a=ig; node /plugin/dist/cli.cjs policy rule npm/next/v16#NEXT-APP-001 "${a}nore"'; then exit 1; fi
event(){ printf '{"session_id":"session","cwd":"/project","permission_mode":"default","hook_event_name":"%s","tool_name":"Write","tool_use_id":"%s","tool_input":{"file_path":"/project/app/%s/route.ts","content":"%s"},"tool_response":{"ok":true}}' "$1" "$2" "${3:-items}" "${4:-$route}" | run hook; }
route='export function GET(){return new Response(null)}'
event SessionStart first >/dev/null
printf '{"session_id":"session","cwd":"/project","hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":{"command":"echo hello"}}' | run hook > "$tmp/normal"
test ! -s "$tmp/normal"
event PreToolUse edit | grep '"permissionDecision": "ask"'
event PreToolUse edit | grep '"permissionDecision": "deny"'
printf 'export function GET(){return new Response(null)}' > "$tmp/project/app/items/route.ts"
event PostToolUse edit
event PreToolUse second second | grep '"permissionDecision": "ask"'
printf %s "$route" > "$tmp/project/app/second/route.ts"
event PostToolUse second second
event Stop end
event UserPromptSubmit next >/dev/null
# Undo, then reintroduce without a matching ticket. The first approval is gone.
printf %s '// removed' > "$tmp/project/app/items/route.ts"
event PostToolUse undo items '// removed'
event PreToolUse cancel | grep '"permissionDecision": "ask"'
event PostToolUseFailure cancel
event PreToolUse cancel | grep '"permissionDecision": "deny"'
printf %s "$route" > "$tmp/project/app/items/route.ts"
event PostToolUse cancel
if event Stop unresolved; then exit 1; fi
printf %s '// removed' > "$tmp/project/app/items/route.ts"
event PostToolUse undo2 items '// removed'
event PreToolUse retry | grep '"permissionDecision": "ask"'
printf %s "$route" > "$tmp/project/app/items/route.ts"
event PostToolUse retry
event Stop resolved
echo '{"version":1,"overrides":{}}' > "$tmp/project/.code-assist/rule-policy.json"
if run check; then exit 1; fi
if [ -n "${1:-}" ]; then
  "${box[@]}" --ro-bind "$1" /claude /claude plugin validate --strict /plugin
  # Managed-only hooks disable panel modules. Exercise the panel separately.
  mkdir "$tmp/empty"
  "${box[@]}" --ro-bind "$tmp/empty" /etc/claude-code --ro-bind "$1" /claude /claude plugin test /plugin
fi
