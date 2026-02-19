import * as blueprints from '@aws-quickstart/eks-blueprints';
import { Duration } from 'aws-cdk-lib/core'
import * as acm from 'aws-cdk-lib/aws-certificatemanager'
import * as rds from 'aws-cdk-lib/aws-rds'
import * as ec2 from 'aws-cdk-lib/aws-ec2'
import { ServiceAccount, KubernetesManifest } from 'aws-cdk-lib/aws-eks';
import { ManagedPolicy, Policy, PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';
import { CoderIamPolicy } from './iam-policy'
import { RdsProvider, AcmCertificateProvider, EipProvider, ARecordProvider } from './coder-infra'

type Environment = {
    name: string
    value: string
}

export interface CoderAddonProps extends blueprints.addons.HelmAddOnUserProps {

    domainName?: string

    wildcardName?: string

    eipResourceKeys?: string[]

    dbUsername?: string
    dbPassword?: string
    dbName?: string

    /**
     * Service Annotations to pass to the Network Load Balancer
     */
    svcAnnotations?: Record<string, string>;

    saName?: string;

    certificateResourceKey?: string;

    dbResourceKey?: string;

    replicaCount?: number;

    env?: Environment[];

}

export const defaultProps: CoderAddonProps = {
    chart: 'coder',
    name: 'coder',
    release: 'coder',
    version: 'v2.30.0',
    repository: 'https://helm.coder.com/v2',
    namespace: 'coder',
    values: {}
}


export class CoderAddon extends blueprints.addons.HelmAddOn {

    readonly options: CoderAddonProps;

    constructor(props?: CoderAddonProps) {
        super({ ...(defaultProps as any), ...props });
        this.options = this.props as CoderAddonProps;
    }

    @blueprints.utils.dependable(blueprints.AwsLoadBalancerControllerAddOn.name)
    deploy(clusterInfo: blueprints.ClusterInfo): Promise<Construct> {

        const ns = blueprints.utils.createNamespace(this.props.namespace!, clusterInfo.cluster, true);
        const cluster = clusterInfo.cluster

        const sa = cluster.addServiceAccount(this.options.name!, {
            name: this.options.name,
            namespace: this.props.namespace
        });

        sa.node.addDependency(ns);

        CoderIamPolicy(
            cluster.stack.partition
        ).Statement.forEach((statement) => {
            sa.addToPrincipalPolicy(
                PolicyStatement.fromJson(statement)
            );
        });

        const ipAllocIds = this.options.eipResourceKeys!.map(key => {
            const eip = clusterInfo.getRequiredResource<ec2.CfnEIP>(key);
            return eip.attrAllocationId
        })
        
        let certArn: string | undefined;
        if (this.options.certificateResourceKey) {
            const cert = clusterInfo.getRequiredResource<acm.ICertificate>(this.options.certificateResourceKey);
            certArn = cert.certificateArn;
        }

        let dbEndpoint: string | undefined;
        if (this.options.dbResourceKey) {
            const dbInstance = clusterInfo.getRequiredResource<rds.IDatabaseInstance>(this.options.dbResourceKey);
            dbEndpoint = dbInstance.instanceEndpoint.socketAddress;
        }
        dbEndpoint = `postgresql://${this.options.dbUsername || 'coder'}:${this.options.dbPassword || 'Coder123456'}@${dbEndpoint}/${this.options.dbName || 'coder'}?sslmode=require`

        const vpc = clusterInfo.cluster.vpc;

        const service = cluster.addManifest('Service', {
            apiVersion: 'v1',
            kind: 'Service',
            metadata: {
                name: this.props.name,
                namespace: this.props.namespace,
                annotations: {
                    "service.beta.kubernetes.io/aws-load-balancer-eip-allocations": ipAllocIds.join(","),
                    "service.beta.kubernetes.io/aws-load-balancer-subnets": vpc.publicSubnets.slice(0,ipAllocIds.length).map(s => s.subnetId).join(','),
                    ...this.options.svcAnnotations,
                    ...(certArn && { "service.beta.kubernetes.io/aws-load-balancer-ssl-cert": certArn })
                }
            },
            spec: {
                type: "LoadBalancer",
                loadBalancerClass: "service.k8s.aws/nlb",
                selector: {
                    "app.kubernetes.io/instance": this.options.name,                                                                                                                     
                    "app.kubernetes.io/name": this.options.name
                },
                ports: [{
                    name: "https",
                    port: 443,
                    protocol: "TCP",
                    targetPort: "http"
                }]
            }
        })

        service.node.addDependency(ns);

        const chart = this.addHelmChart(clusterInfo, {
            coder: {
                image: {
                    repo: "ghcr.io/coder/coder",
                    tag: this.options.version,
                    pullPolicy: "IfNotPresent"
                },
                serviceAccount: {
                    disableCreate: true,
                    name: sa.serviceAccountName
                },
                service: {
                    enable: false
                },
                replicaCount: this.options.replicaCount || 1,
                env: [
                    ...(this.options.env || []),
                    ...(dbEndpoint ? [{ name: "CODER_PG_CONNECTION_URL", value: dbEndpoint }] : []),
                    ...(this.options.domainName ? [{ name: "CODER_ACCESS_URL", value: `https://${this.options.domainName}` }] : []),
                    ...(this.options.wildcardName ? [{ name: "CODER_WILDCARD_ACCESS_URL", value: `${this.options.wildcardName}` }] : []),
                    ...(this.options.wildcardName ? [{ name: "CODER_REDIRECT_TO_ACCESS_URL", value: "false" }] : []), // TLS Terminated at the Load Balancer Level
                    ...(this.options.wildcardName ? [{ name: "CODER_TLS_ENABLE", value: "false" }] : []),
                    ...(this.options.wildcardName ? [{ name: "CODER_PROVISIONER_DAEMONS", value: "4" }] : []),   
                ]
            }
        }, undefined, true, Duration.minutes(15));
        chart.node.addDependency(sa);
        chart.node.addDependency(service);
        return Promise.resolve(chart); // returning this promise will enable other add-ons to declare dependency on this addon.
    }
}