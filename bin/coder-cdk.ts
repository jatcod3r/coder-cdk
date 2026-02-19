#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib/core';
import * as eks from 'aws-cdk-lib/aws-eks';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as blueprints from '@aws-quickstart/eks-blueprints';
import { CoderAddon } from '../lib/coder-addon'
import { RdsProvider, AcmCertificateProvider, EipProvider, ARecordProvider } from '../lib/coder-infra'

const app = new cdk.App({
  context: {
    '@aws-cdk/aws-lambda:useCdkManagedLogGroup': false,
  },
});

const appName = 'automode-cluster';

const cluster = new blueprints.AutomodeClusterProvider({
  id: "coder-test-deployment",
  version: eks.KubernetesVersion.V1_34,
  vpcSubnets: [{ subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS }],
  nodePools: ["system", "general-purpose"],
});

const domainName = process.env.CODER_DOMAIN_NAME!
const wildcardName = process.env.CODER_WILDCARD_NAME!
const dbName = process.env.CODER_DB_NAME!
const username = process.env.CODER_DB_USERNAME!
const password = process.env.CODER_DB_PASSWORD!
const coderCertResourceKey = "coder-cert"
const dbResourceKey = "coder-pgsql"
const eipResourceKeys: string[] = [
  "eip1",
  "eip2"
]
const wildcardResourceKey = "wildcard"
const primaryResourceKey = "primary"

blueprints.HelmAddOn.validateHelmVersions = true; // optional if you would like to check for newer versions
const addOns: Array<blueprints.ClusterAddOn> = [
  new blueprints.addons.MetricsServerAddOn(),
  new blueprints.addons.VpcCniAddOn(), // support network policies ootb
  new blueprints.addons.CoreDnsAddOn(),
  new blueprints.addons.KubeProxyAddOn(),
  new blueprints.addons.AwsLoadBalancerControllerAddOn(),
  // new blueprints.addons.ExternalDnsAddOn({
  //   hostedZoneResources: [ domainName ]
  // }),
  new CoderAddon({
    domainName,
    wildcardName,
    certificateResourceKey: coderCertResourceKey,
    dbResourceKey,
    eipResourceKeys,
    svcAnnotations: {
      "service.beta.kubernetes.io/aws-load-balancer-nlb-target-type": "instance",
      "service.beta.kubernetes.io/aws-load-balancer-scheme": "internet-facing",
      "service.beta.kubernetes.io/aws-load-balancer-attributes": "deletion_protection.enabled=false"
    }
  })
];

const apexDomain = domainName.split(".").slice(-2).join(".")

const stack = blueprints.EksBlueprint.builder()
    .account(process.env.CDK_DEFAULT_ACCOUNT)
    .region(process.env.CDK_DEFAULT_REGION)    
    .resourceProvider(blueprints.GlobalResources.Vpc, new blueprints.VpcProvider())
    .resourceProvider(dbResourceKey, new RdsProvider(dbName, {
      username,
      password: new cdk.SecretValue(password),
    }))
    .resourceProvider(apexDomain, new blueprints.LookupHostedZoneProvider(apexDomain))
    .resourceProvider(eipResourceKeys[0], new EipProvider("0"))
    .resourceProvider(eipResourceKeys[1], new EipProvider("1"))
    .resourceProvider(primaryResourceKey, new ARecordProvider(primaryResourceKey, eipResourceKeys, apexDomain, domainName))
    .resourceProvider(wildcardResourceKey, new ARecordProvider(wildcardResourceKey, eipResourceKeys, apexDomain, wildcardName))
    .resourceProvider(coderCertResourceKey, new AcmCertificateProvider(domainName, [wildcardName]))
    .addOns(...addOns)
    .useDefaultSecretEncryption(true) // set to false to turn secret encryption off (non-production/demo cases)
    .clusterProvider(cluster).build(app, appName)