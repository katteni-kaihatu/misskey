#!/bin/bash
# SPDX-FileCopyrightText: syuilo and misskey-project
# SPDX-License-Identifier: AGPL-3.0-only

set -euo pipefail
: "${IOS_DEVICE:?Set IOS_DEVICE to the paired iPhone identifier from xcrun devicectl list devices}"
directory="$(mktemp -d)"
trap 'rm -f "$directory/errors.log"; rmdir "$directory"' EXIT
xcrun devicectl device copy from --quiet --device "$IOS_DEVICE" \
  --domain-type appDataContainer --domain-identifier dev.gridspace.ios \
  --source tmp/gridspace-api-errors.log --destination "$directory/errors.log"
cat "$directory/errors.log"
