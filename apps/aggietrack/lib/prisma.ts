import { neonConfig } from "@neondatabase/serverless";
import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaPg } from "@prisma/adapter-pg";
import ws from "ws";
import { PrismaClient } from "./generated/prisma/client";

neonConfig.webSocketConstructor = ws;

function sanitizeConnectionString(raw: string) {
    try {
        const url = new URL(raw);
        url.searchParams.delete("channel_binding");
        return url.toString();
    } catch {
        return raw;
    }
}

function getConnectionString() {
    const raw = process.env.DATABASE_URL;
    if (!raw) {
        throw new Error("DATABASE_URL is not set");
    }
    return sanitizeConnectionString(raw);
}

function createAdapter() {
    const connectionString = getConnectionString();
    if (connectionString.includes("neon.tech")) {
        return new PrismaNeon({ connectionString });
    }
    // Increase pool for load test: 500 concurrent users need more than default 10 connections
    // PostgreSQL max_connections=100, so use 60 to leave headroom
    return new PrismaPg({
        connectionString,
        max: parseInt(process.env.DATABASE_POOL_MAX || "60", 10),
        min: parseInt(process.env.DATABASE_POOL_MIN || "10", 10),
    });
}

function createPrismaClient() {
    return new PrismaClient({
        adapter: createAdapter(),
    });
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function getPrismaClient() {
    if (process.env.NODE_ENV === "production") {
        globalForPrisma.prisma ??= createPrismaClient();
        return globalForPrisma.prisma;
    }

    globalForPrisma.prisma = createPrismaClient();
    return globalForPrisma.prisma;
}

export const prisma = getPrismaClient();

