# AggieTrack
Information Technology Degree Tracking Platform

> **Note:** The `preview` branch contains the active development version with the latest features and fixes for the final report. The `main` branch is currently behind and will be updated after final approval.

A comprehensive student advising and degree planning system for the Information Technology program at North Carolina A&T State University.

## Overview

AggieTrack helps students plan their courses, track degree progress, and coordinate with advisors. The platform includes:

- **Student Portal**: Course planning, degree progress tracking, and transcript management
- **Advisor Tools**: Plan review, approval workflow, appointment scheduling, and student management
- **Test Manager**: Quality assurance and test data management

## Tech Stack

- **Framework**: Next.js 16 with TypeScript
- **Database**: PostgreSQL with Prisma ORM
- **Authentication**: Better Auth
- **Monorepo**: pnpm + Turborepo
- **Deployment**: Vercel + Neon

## Getting Started

### Prerequisites

- Node.js 20+ and pnpm 9+
- PostgreSQL database (local or Neon)
- Resend API key for email functionality

### Installation

```bash
# Install dependencies
pnpm install

# Set up environment variables
cp apps/aggietrack/.env.example apps/aggietrack/.env.local

# Edit .env.local with your database connection string and API keys
# See apps/aggietrack/.env.example for required variables

# Run database migrations
pnpm --filter aggietrack migrate:deploy

# Seed the catalog and test data
pnpm --filter aggietrack seed

# Start development servers
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000) for the main app and [http://localhost:3001](http://localhost:3001) for the test manager.

### Available Scripts

**Main application (aggietrack):**
- `pnpm --filter aggietrack dev` - Start development server
- `pnpm --filter aggietrack build` - Build for production
- `pnpm --filter aggietrack migrate:deploy` - Run database migrations
- `pnpm --filter aggietrack seed` - Seed database with catalog and test data
- `pnpm --filter aggietrack test` - Run automated tests

**Test Manager:**
- `pnpm --filter test-manager dev` - Start test manager development server
- `pnpm --filter test-manager build` - Build test manager
- `pnpm --filter test-manager migrate:deploy` - Run test manager migrations
- `pnpm --filter test-manager seed` - Seed test manager data

**Monorepo:**
- `pnpm dev` - Start all applications in development mode
- `pnpm build` - Build all applications
- `pnpm lint` - Run linters across all packages

## Project Structure

```
apps/
  aggietrack/        # Main student portal application
    app/             # Next.js app directory
    lib/             # Business logic and utilities
    prisma/          # Database schema and migrations
    components/      # React components
  test-manager/      # QA and test account management
packages/
  ui/                # Shared UI components
docs/                # Documentation
  backup.md          # Database backup procedures
  agt-17-*.md        # Advisor appointment system docs
```

## Documentation

- **Database Backups**: See [docs/backup.md](docs/backup.md) for automated backup schedule and restoration procedures
- **Advisor Appointments**: See [docs/agt-17-implementation.md](docs/agt-17-implementation.md) for appointment system design
- **Test Plan**: See `apps/test-manager/data/workbook.json` for comprehensive test procedures and requirements
- **Prisma Schema**: See `apps/aggietrack/prisma/schema/` for database models

## Development

### Database Migrations

```bash
# Create a new migration after schema changes
pnpm --filter aggietrack prisma migrate dev --name your_migration_name

# Apply migrations to production/preview
pnpm --filter aggietrack migrate:deploy
```

### Testing

```bash
# Run all tests
pnpm --filter aggietrack test

# Run specific test file
node --import tsx --test apps/aggietrack/lib/your-test-file.test.ts
```

## Deployment

The application is deployed on Vercel with a Neon PostgreSQL database:

- **Preview Deployment**: Connected to `preview` branch (active development)
- **Production**: Connected to `main` branch (pending final approval)

### Environment Variables

Required secrets in Vercel:
- `DATABASE_URL` - PostgreSQL connection string
- `BETTER_AUTH_SECRET` - Authentication secret key
- `RESEND_API_KEY` - Email API key
- `EMAIL_FROM` - Verified sender email address

See `apps/aggietrack/.env.example` for complete list and descriptions.

## Automated Backups

The repository includes a GitHub Actions workflow for nightly database backups:
- Schedule: 2:00 AM UTC daily
- Storage: GitHub Actions artifacts (30-day retention)
- Manual trigger: Available via Actions tab

Required repository secret: `DATABASE_URL`

See [docs/backup.md](docs/backup.md) for complete details and restoration instructions.

## Contributing

This is a senior capstone project (CST 499) for Fall 2026. Development follows the test plan and requirements documented in the test manager application.
