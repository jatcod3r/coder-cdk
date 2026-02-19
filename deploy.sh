#!/usr/bin/env bash

set -ae -o pipefail

source .env
cdk deploy --require-approval=never --profile $CDK_DEFAULT_PROFILE