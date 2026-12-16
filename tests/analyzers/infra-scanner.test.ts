import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scanInfraFiles } from "../../src/analyzers/infra/infra-scanner.js";

let repoRoot: string;
const files: string[] = [];

function write(relativePath: string, content: string): string {
  const absolute = join(repoRoot, relativePath);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, content);
  files.push(absolute);
  return absolute;
}

beforeEach(() => {
  repoRoot = mkdtempSync(join(tmpdir(), "eb-infra-"));
  files.length = 0;
});

afterEach(() => {
  rmSync(repoRoot, { recursive: true, force: true });
});

function writeFixtures(): void {
  write(
    "services/order/Dockerfile",
    `FROM node:22-alpine AS build
WORKDIR /app
COPY . .
RUN npm ci && npm run build
FROM node:22-alpine
EXPOSE 8080 9090/tcp
ENTRYPOINT ["node", "server.js"]
`,
  );
  write(
    "deploy/k8s/app.yaml",
    `apiVersion: apps/v1
kind: Deployment
metadata:
  name: order-service
  annotations:
    ledger.io/callback: http://order-service:8080/callback
spec:
  template:
    spec:
      containers:
        - name: app
          image: acme/order:1.2.3
          ports:
            - containerPort: 8080
          env:
            - name: DATABASE_URL
              value: postgres://user:hunter2@db:5432/orders
            - name: STRIPE_KEY
              valueFrom:
                secretKeyRef:
                  name: stripe
                  key: api-key
---
apiVersion: v1
kind: Service
metadata:
  name: order-service
spec:
  ports:
    - port: 80
      targetPort: 8080
---
apiVersion: kafka.strimzi.io/v1beta2
kind: KafkaTopic
metadata:
  name: orders-events
spec:
  topicName: orders.events
`,
  );
  write(
    "deploy/helm/templates/worker.yaml",
    `apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{ .Release.Name }}-worker
spec:
  template:
    spec:
      containers:
        - name: worker
          image: "{{ .Values.image.repository }}:{{ .Values.image.tag }}"
          ports:
            - containerPort: {{ .Values.port }}
`,
  );
  write(
    "deploy/helm/templates/conditional.yaml",
    `{{- if .Values.cron.enabled }}
apiVersion: batch/v1
kind: CronJob
metadata:
  name: nightly
{{- end }}
`,
  );
  write(
    "docker-compose.yml",
    `services:
  api:
    image: acme/api:latest
    ports:
      - "8080:80"
    environment:
      DATABASE_URL: postgres://user:hunter2@db:5432/app
  postgres:
    image: postgres:16
    ports:
      - "5432:5432"
`,
  );
  write(
    "infra/main.tf",
    `resource "aws_sns_topic" "orders" {
  name = "orders"
}

resource "aws_sqs_queue" "orders_dlq" {
  name = "orders-dlq"
}

resource "aws_db_instance" "ledger" {
  engine   = "postgres"
  password = "super-secret"
}

resource "aws_s3_bucket" "artifacts" {
  bucket = "acme-artifacts"
}

module "vpc" {
  source = "./vpc"
}
`,
  );
}

describe("scanInfraFiles", () => {
  it("extracts services, ports and resources from every manifest type", async () => {
    writeFixtures();
    const fragment = await scanInfraFiles(repoRoot, files);

    const serviceNames = fragment.services.map((service) => service.name);
    expect(serviceNames).toContain("order");
    expect(serviceNames).toContain("order-service");
    expect(serviceNames).toContain("api");
    expect(serviceNames).toContain("postgres");

    expect(fragment.ports).toEqual(
      expect.arrayContaining([80, 8080, 5432, 9090]),
    );

    const orderService = fragment.services.find(
      (service) => service.name === "order",
    );
    expect(orderService?.image).toBe("node:22-alpine");
    expect(orderService?.command).toContain("node");
    expect(orderService?.ports).toEqual([8080, 9090]);

    const deployment = fragment.services.find(
      (service) =>
        service.name === "order-service" && service.kind === "kubernetes",
    );
    expect(deployment?.envKeys).toEqual(["DATABASE_URL", "STRIPE_KEY"]);
    expect(deployment?.urls).toContain("http://order-service:8080/callback");

    expect(fragment.topics).toEqual(
      expect.arrayContaining(["orders.events", "orders", "orders_dlq"]),
    );
    expect(fragment.databases).toEqual(
      expect.arrayContaining(["ledger", "postgres"]),
    );
    const resourceKinds = fragment.resources.map(
      (resource) => `${resource.kind}:${resource.name}`,
    );
    expect(resourceKinds).toContain("topic:orders.events");
    expect(resourceKinds).toContain("bucket:artifacts");
    expect(resourceKinds).toContain("module:vpc");
  });

  it("never persists secret values", async () => {
    writeFixtures();
    const fragment = await scanInfraFiles(repoRoot, files);
    const serialized = JSON.stringify(fragment);
    expect(serialized).not.toContain("hunter2");
    expect(serialized).not.toContain("super-secret");
    expect(serialized).not.toContain("postgres://user");
  });

  it("survives invalid Helm templates with warnings", async () => {
    writeFixtures();
    const fragment = await scanInfraFiles(repoRoot, files);
    expect(fragment.warnings.length).toBeGreaterThan(0);
    expect(fragment.warnings.join("\n")).toContain("conditional.yaml");
  });

  it("ignores files outside the repository root", async () => {
    const outside = mkdtempSync(join(tmpdir(), "eb-infra-outside-"));
    try {
      const outsideFile = join(outside, "Dockerfile");
      writeFileSync(outsideFile, "FROM evil\nEXPOSE 6666\n");
      const fragment = await scanInfraFiles(repoRoot, [outsideFile]);
      expect(fragment.services).toEqual([]);
      expect(fragment.ports).toEqual([]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
