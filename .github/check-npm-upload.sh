#!/bin/bash
# sets perform_npm_upload=1 (in $GITHUB_OUTPUT) when package.json's version is not yet on npm
NPM_PKG_NAME=$(node -p "require('./package.json').name")
NPM_PKG_VERSION=$(node -p "require('./package.json').version")
if [ -n "$(npm view "$NPM_PKG_NAME@$NPM_PKG_VERSION" version 2>/dev/null)" ]; then
  UPLOAD_TO_NPM=0
  echo "$NPM_PKG_NAME $NPM_PKG_VERSION was found on npm."
else
  UPLOAD_TO_NPM=1
  echo "$NPM_PKG_NAME $NPM_PKG_VERSION wasn't found on npm."
fi
echo "perform_npm_upload=$UPLOAD_TO_NPM" >> "$GITHUB_OUTPUT"
