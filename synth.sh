#!/usr/bin/env bash

set -ae -o pipefail

source .env
cdk synth --profile $CDK_DEFAULT_PROFILE