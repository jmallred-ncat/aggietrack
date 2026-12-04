# Database Backup Documentation

## Overview

AggieTrack implements automated nightly database backups to meet the NFR-5 requirement for daily backups that can be restored.

## Backup Schedule

- **Frequency:** Nightly at 2:00 AM UTC
- **Method:** Automated GitHub Actions workflow
- **Retention:** 30 days
- **Storage:** GitHub Actions artifacts (encrypted at rest by GitHub)

## Implementation

The backup system uses a GitHub Actions workflow (`.github/workflows/database-backup.yml`) that:

1. Runs `pg_dump` against the Neon PostgreSQL database
2. Compresses the backup file with gzip (compression level 9)
3. Generates a SHA256 checksum for integrity verification
4. Verifies backup integrity before upload
5. Stores the backup as a GitHub Actions artifact with 30-day retention
6. Logs timestamp, size, and checksum for audit trail

## Required Secrets

**Repository secret that must be configured:**

- `DATABASE_URL` - Full PostgreSQL connection string for the database

**Format:** `postgresql://user:password@host:port/database?sslmode=require`

**How to add:**
1. Go to repository Settings → Secrets and variables → Actions
2. Click "New repository secret"
3. Name: `DATABASE_URL`
4. Value: The full connection string from Neon (found in Neon dashboard under Connection Details)
5. Click "Add secret"

**Security note:** This secret is only accessible to GitHub Actions workflows and is never exposed in logs or outputs.

## Manual Backup

To trigger a backup manually:

1. Go to Actions tab in GitHub
2. Select "Daily Database Backup" workflow
3. Click "Run workflow"
4. Select branch (usually `preview`)
5. Click "Run workflow"

## Backup Evidence

Each backup run provides verifiable evidence in the workflow summary:

- **Timestamp:** When the backup was created (UTC)
- **Size:** Compressed backup file size
- **SHA256 Checksum:** For integrity verification
- **Status:** Success/failure indication
- **Artifact Name:** Direct link to download the backup

## Restoring from Backup

### Prerequisites

- PostgreSQL client tools installed (`psql`, `pg_restore`)
- Access to download GitHub Actions artifacts
- Target database credentials

### Restoration Steps

1. **Download the backup:**
   - Go to Actions tab → Select the backup workflow run
   - Under "Artifacts", download the backup artifact
   - Extract the `.tar` or `.zip` file

2. **Verify integrity:**
   ```bash
   sha256sum -c aggietrack_backup_YYYY-MM-DD_HH-MM-SS_UTC.sql.gz.sha256
   ```

3. **Decompress the backup:**
   ```bash
   gunzip aggietrack_backup_YYYY-MM-DD_HH-MM-SS_UTC.sql.gz
   ```

4. **Restore to a database:**

   **Option A: Restore to a new Neon branch (recommended for testing):**
   ```bash
   # Create a new branch in Neon first (via Neon dashboard or CLI)
   # Get the connection string for the new branch
   psql "postgresql://user:password@host/database?sslmode=require" < aggietrack_backup_YYYY-MM-DD_HH-MM-SS_UTC.sql
   ```

   **Option B: Restore to local PostgreSQL:**
   ```bash
   # Create a new database
   createdb aggietrack_restore
   
   # Restore the backup
   psql -d aggietrack_restore < aggietrack_backup_YYYY-MM-DD_HH-MM-SS_UTC.sql
   ```

5. **Verify restoration:**
   ```bash
   # Connect and check tables
   psql "your_connection_string"
   
   # Check row counts
   SELECT COUNT(*) FROM "User";
   SELECT COUNT(*) FROM "StudentProfile";
   SELECT COUNT(*) FROM "PlannedCourse";
   
   # Verify critical records
   SELECT email, role FROM "User" LIMIT 5;
   ```

6. **Test application connectivity:**
   - Update `.env.local` with the restored database connection string
   - Start the application: `pnpm dev`
   - Verify student plans load correctly
   - Test a sample workflow (login, view planner)

## Backup Verification

The workflow includes automated verification steps:

1. **Checksum verification:** Confirms file integrity after compression
2. **Compression integrity:** Tests gzip file is not corrupted
3. **Backup log:** Records all operations and any warnings from pg_dump

## Cost

**This backup solution costs nothing:**
- GitHub Actions provides 2,000 minutes/month free for private repositories
- Each backup run takes ~2-3 minutes
- 30 nightly backups = ~90 minutes/month (well within free tier)
- Artifact storage up to 500MB is free

## Monitoring

To verify backups are running:

1. Check the Actions tab for daily runs at 2:00 AM UTC
2. Review workflow summaries for size, checksum, and success status
3. The backup log artifact contains detailed `pg_dump` output

## Troubleshooting

### Backup fails with "connection refused"

- Verify `DATABASE_URL` secret is correctly set
- Check Neon database is accessible (not paused)
- Verify connection string includes `?sslmode=require`

### Backup artifact is missing

- Check workflow completed successfully
- Artifacts are automatically deleted after 30 days
- Run a manual backup if needed

### Restore fails with "permission denied"

- Remove `--no-owner --no-acl` from the restore if running as database owner
- Or restore to a database where you have full permissions

## Compliance

This backup system satisfies NFR-5 requirements:

✅ **Daily schedule:** Nightly at 2:00 AM UTC  
✅ **Verifiable evidence:** Timestamp, size, and checksum logged in each run  
✅ **Can be restored:** Full pg_dump with documented restoration steps  
✅ **Retention:** 30-day artifact retention ensures recent recovery points  
✅ **Zero cost:** Runs entirely within GitHub Actions free tier  
✅ **Secure:** Encrypted at rest by GitHub, DATABASE_URL never exposed

## Future Enhancements

Potential improvements for a production system:

- Rotate backups to external storage (S3, Google Cloud Storage)
- Implement automated restore testing
- Add backup size monitoring and alerts
- Configure longer retention policies for monthly snapshots
- Implement incremental backups for large databases
