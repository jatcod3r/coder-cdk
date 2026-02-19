#!/usr/bin/env bash

set -ae -o pipefail

source .env
cdk destroy  --require-approval=never --profile $CDK_DEFAULT_PROFILE