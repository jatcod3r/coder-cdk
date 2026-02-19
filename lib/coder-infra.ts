import * as blueprints from '@aws-quickstart/eks-blueprints';
import * as cdk from 'aws-cdk-lib/core';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as r53 from 'aws-cdk-lib/aws-route53';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cr from 'aws-cdk-lib/custom-resources';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as ec2 from 'aws-cdk-lib/aws-ec2';

export class RdsProvider implements blueprints.ResourceProvider<rds.DatabaseInstance> {
    constructor(
        private databaseName: string,
        private credentials: rds.Credentials,
        private port: number = 5432,
    ) {}

    provide(context: blueprints.ResourceContext): rds.DatabaseInstance {
        const vpc = context.get<ec2.IVpc>(blueprints.GlobalResources.Vpc);
        if (!vpc) {
            throw new Error('VPC resource provider must be registered');
        }

        const rdsSg = new ec2.SecurityGroup(context.scope, 'PostgreSG', {
            vpc,
            description: 'PostgreSG Access',
            allowAllOutbound: true,
        });
        rdsSg.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(5432), 'Allow PostgreSG traffic')

        return new rds.DatabaseInstance(context.scope, 'CoderDatabase', {
            engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_15 }),
            vpc, 
            credentials: this.credentials,
            databaseName: this.databaseName,
            port: this.port,
            securityGroups: [rdsSg],
            vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
            instanceType: ec2.InstanceType.of(ec2.InstanceClass.T3, ec2.InstanceSize.MEDIUM),
        });
    }
}

export class EipProvider implements blueprints.ResourceProvider<ec2.CfnEIP> {

    constructor(
        private id: string
    ) {} 

    provide(context: blueprints.ResourceContext): ec2.CfnEIP {
        return new ec2.CfnEIP(context.scope, `${this.id}-EIP`, {
            domain: "vpc"
        })
    }
}

export class ARecordProvider implements blueprints.ResourceProvider<r53.ARecord> {

    constructor(
        private id: string,
        private eipResourceKeys: string[],
        private zoneName: string ,
        private recordName: string
    ) {}

    provide(context: blueprints.ResourceContext): r53.ARecord {
        const hostedZone = context.get<r53.IHostedZone>(this.zoneName);
        const eips = this.eipResourceKeys.map(key => {
            const eip = context.get<ec2.CfnEIP>(key);
            return eip!.ref
        })
        return new r53.ARecord(context.scope, `${this.id}-Record`, {
            zone: hostedZone!,
            recordName: this.recordName,
            target: r53.RecordTarget.fromIpAddresses(...eips)
        })
        
    }
}

export class AcmCertificateProvider implements blueprints.ResourceProvider<acm.Certificate> {
    
    constructor(
        private domainName: string,
        private subjectAlternativeNames?: string[]
    ) {}

    provide(context: blueprints.ResourceContext): acm.Certificate {
        const hostedZone = context.get<r53.IHostedZone>(this.domainName);
        return new acm.Certificate(context.scope, 'Certificate', {
            domainName: this.domainName,
            subjectAlternativeNames: this.subjectAlternativeNames || undefined,
            validation: acm.CertificateValidation.fromDns(hostedZone),
        });
    }
}

export class CoderLoginProvider implements blueprints.ResourceProvider<cdk.CustomResource> {
    
    constructor(
        private id: string,
        private publicIp: string,
        private url: string,
        private email: string,
        private password: string,
    ) {}

    provide(context: blueprints.ResourceContext): cdk.CustomResource {
        const handler = new lambda.Function(context.scope , 'my-handler', {
            runtime: lambda.Runtime.PYTHON_3_14,
            handler: 'index.handler',
            code: lambda.Code.fromInline(`
                // exports.handler = async (event, context) => {
                //     return {
                //     PhysicalResourceId: '1234',
                //     NoEcho: true,
                //     Data: {
                //         mySecret: 'secret-value',
                //         hello: 'world',
                //         ghToken: 'gho_xxxxxxx',
                //     },
                //     };
            };`),
        });

        const provider = new cr.Provider(context.scope , `${this.id}-CoderLogin-Provider`, {
            onEventHandler: handler,
        });

        return new cdk.CustomResource(context.scope , `${this.id}-CoderLogin-CR`, {
            serviceToken: provider.serviceToken,
        });
    }
}

export class CoderFirstUserProvider implements blueprints.ResourceProvider<cdk.CustomResource> {
    
    constructor(
        private id: string,
        private publicIp: string,
        private url: string,
        private email: string,
        private password: string,
        private license: string,
    ) {}

    provide(context: blueprints.ResourceContext): cdk.CustomResource {
        const handler = new lambda.Function(context.scope , `${this.id}-CoderFirstUser`, {
            runtime: lambda.Runtime.PYTHON_3_14,
            handler: 'index.handler',
            code: lambda.Code.fromInline(""),
        });

        const provider = new cr.Provider(context.scope , `${this.id}-CoderFirstUser-Provider`, {
            onEventHandler: handler,
        });

        return new cdk.CustomResource(context.scope , `${this.id}-CoderFirstUser-CR`, {
            serviceToken: provider.serviceToken,
        });
    }
}

export class CoderAddLicenseProvider implements blueprints.ResourceProvider<cdk.CustomResource> {
    
    constructor(
        private id: string,
        private publicIp: string,
        private url: string,
        private email: string,
        private password: string,
        private license: string,
    ) {}

    provide(context: blueprints.ResourceContext): cdk.CustomResource {
        const handler = new lambda.Function(context.scope , `${this.id}-CoderAddLicense`, {
            runtime: lambda.Runtime.PYTHON_3_14,
            handler: 'index.handler',
            code: lambda.Code.fromInline(""),
        });

        const provider = new cr.Provider(context.scope , `${this.id}-CoderAddLicense-Provider`, {
            onEventHandler: handler,
        });

        return new cdk.CustomResource(context.scope , `${this.id}-CoderAddLicense-CR`, {
            serviceToken: provider.serviceToken,
        });
    }
}
