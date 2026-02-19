#!/usr/bin/env bash

set -ae -o pipefail

source .env
cdk bootstrap --profile $CDK_DEFAULT_PROFILE --region $CDK_DEFAULT_REGION