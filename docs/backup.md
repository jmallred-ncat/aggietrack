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

1. Runs `pg_dump` against the Neon PostgreSQL database (output to stdout, never disk)
2. Pipes through gzip compression (level 9)
3. Encrypts with GPG AES256 symmetric encryption
4. Generates a SHA256 checksum of the encrypted file
5. Verifies encrypted backup can be decrypted (without writing plaintext to disk)
6. Stores the encrypted backup as a GitHub Actions artifact with 30-day retention
7. Logs timestamp, encrypted size, and checksum for audit trail

**Security measures:**
- Plaintext SQL never written to disk or logs
- Connection string sanitized from logs
- Encrypted file uses `.sql.gz.gpg` extension
- Workflow fails if encryption passphrase is missing (fail-closed)
- Safe for public repository (artifacts are encrypted)

## Required Secrets

**Two repository secrets must be configured:**

### 1. DATABASE_URL
- **Purpose:** PostgreSQL connection string for pg_dump
- **Format:** `postgresql://user:password@host:port/database?sslmode=require`
- **Source:** Neon dashboard under Connection Details

### 2. BACKUP_ENCRYPTION_PASSPHRASE
- **Purpose:** AES256 encryption passphrase for backup files
- **Format:** Strong passphrase (minimum 20 characters recommended)
- **Example:** Generate with: `openssl rand -base64 32`
- **⚠️ CRITICAL:** Store this passphrase securely. Without it, backups cannot be restored.

**Why encryption is required:**
This repository is PUBLIC. GitHub Actions artifacts on public repositories can be downloaded by any signed-in GitHub user. Encrypting backups with GPG AES256 ensures database contents remain confidential even if someone downloads the artifact.

**How to add secrets:**
1. Go to repository Settings → Secrets and variables → Actions
2. Click "New repository secret"
3. For DATABASE_URL:
   - Name: `DATABASE_URL`
   - Value: Full connection string from Neon
4. For BACKUP_ENCRYPTION_PASSPHRASE:
   - Name: `BACKUP_ENCRYPTION_PASSPHRASE`
   - Value: Strong passphrase (save a copy in a secure location!)
5. Click "Add secret" for each

**Security notes:**
- Secrets are only accessible to GitHub Actions workflows
- Connection strings are never written to logs or artifacts
- Plaintext SQL never touches disk during backup
- Workflow fails closed if BACKUP_ENCRYPTION_PASSPHRASE is missing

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
- **Encrypted Size:** Compressed and encrypted backup file size
- **SHA256 Checksum:** Of the encrypted file for integrity verification
- **Encryption Method:** AES256 via GPG symmetric
- **Status:** Success/failure indication
- **Artifact Name:** Direct link to download the encrypted backup

**Security verification:**
- Workflow fails if BACKUP_ENCRYPTION_PASSPHRASE is missing
- Logs show "Encrypted backup completed successfully"
- File extension is `.sql.gz.gpg` (not `.sql.gz`)
- No plaintext or connection strings in logs or artifacts

## Restoring from Backup

### Prerequisites

- PostgreSQL client tools installed (`psql`, `pg_restore`)
- GPG installed (usually pre-installed on Linux/Mac)
- Access to download GitHub Actions artifacts
- **BACKUP_ENCRYPTION_PASSPHRASE** (the same passphrase used for encryption)
- Target database credentials

### Restoration Steps

1. **Download the encrypted backup:**
   - Go to Actions tab → Select the backup workflow run
   - Under "Artifacts", download the backup artifact
   - Extract the `.tar` or `.zip` file
   - You should have: `aggietrack_backup_YYYY-MM-DD_HH-MM-SS_UTC.sql.gz.gpg` and `.sha256` file

2. **Verify integrity of encrypted file:**
   ```bash
   sha256sum -c aggietrack_backup_YYYY-MM-DD_HH-MM-SS_UTC.sql.gz.gpg.sha256
   ```
   
   This should output: `aggietrack_backup_YYYY-MM-DD_HH-MM-SS_UTC.sql.gz.gpg: OK`

3. **Decrypt and decompress:**
   ```bash
   # Decrypt with GPG (will prompt for passphrase)
   gpg --decrypt aggietrack_backup_YYYY-MM-DD_HH-MM-SS_UTC.sql.gz.gpg | \
       gunzip > aggietrack_backup_YYYY-MM-DD_HH-MM-SS_UTC.sql
   
   # Or decrypt in one step without writing plaintext to disk:
   # (Recommended for production restores)
   gpg --decrypt aggietrack_backup_YYYY-MM-DD_HH-MM-SS_UTC.sql.gz.gpg | \
       gunzip | \
       psql "postgresql://user:password@host/database?sslmode=require"
   ```
   
   **Security note:** The piped command never writes plaintext to disk.

4. **Restore to a database:**

   **Option A: Restore to a new Neon branch (recommended for testing):**
   ```bash
   # Create a new branch in Neon first (via Neon dashboard or CLI)
   # Get the connection string for the new branch
   
   # Method 1: From decrypted file
   psql "postgresql://user:password@host/database?sslmode=require" \
       < aggietrack_backup_YYYY-MM-DD_HH-MM-SS_UTC.sql
   
   # Method 2: Decrypt and restore in one command (no plaintext file)
   gpg --decrypt aggietrack_backup_YYYY-MM-DD_HH-MM-SS_UTC.sql.gz.gpg | \
       gunzip | \
       psql "postgresql://user:password@host/database?sslmode=require"
   ```

   **Option B: Restore to local PostgreSQL:**
   ```bash
   # Create a new database
   createdb aggietrack_restore
   
   # Restore from decrypted file
   psql -d aggietrack_restore < aggietrack_backup_YYYY-MM-DD_HH-MM-SS_UTC.sql
   
   # Or restore directly from encrypted backup
   gpg --decrypt aggietrack_backup_YYYY-MM-DD_HH-MM-SS_UTC.sql.gz.gpg | \
       gunzip | \
       psql -d aggietrack_restore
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

7. **Clean up decrypted files:**
   ```bash
   # Securely delete plaintext backup file after restoration
   shred -u aggietrack_backup_YYYY-MM-DD_HH-MM-SS_UTC.sql
   # or
   rm -P aggietrack_backup_YYYY-MM-DD_HH-MM-SS_UTC.sql  # macOS
   ```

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

### Backup fails with "BACKUP_ENCRYPTION_PASSPHRASE secret is not set"

- Add the `BACKUP_ENCRYPTION_PASSPHRASE` repository secret
- Generate a strong passphrase: `openssl rand -base64 32`
- Store the passphrase securely (you'll need it to restore backups)

### Backup fails with "connection refused"

- Verify `DATABASE_URL` secret is correctly set
- Check Neon database is accessible (not paused)
- Verify connection string includes `?sslmode=require`

### Backup artifact is missing

- Check workflow completed successfully
- Artifacts are automatically deleted after 30 days
- Run a manual backup if needed

### Cannot decrypt backup ("decryption failed")

- Verify you're using the same passphrase that was set in BACKUP_ENCRYPTION_PASSPHRASE
- Check the encrypted file wasn't corrupted (verify sha256sum first)
- Ensure gpg is installed: `gpg --version`

### Restore fails with "permission denied"

- Remove `--no-owner --no-acl` from pg_dump if running as database owner
- Or restore to a database where you have full permissions

## Compliance

This backup system satisfies NFR-5 requirements:

✅ **Daily schedule:** Nightly at 2:00 AM UTC  
✅ **Verifiable evidence:** Timestamp, encrypted size, and checksum logged in each run  
✅ **Can be restored:** Full pg_dump with documented restoration steps (including decryption)  
✅ **Retention:** 30-day artifact retention ensures recent recovery points  
✅ **Zero cost:** Runs entirely within GitHub Actions free tier  
✅ **Secure for public repos:** AES256 encrypted before upload, plaintext never touches disk  
✅ **Fail-closed:** Workflow fails if encryption passphrase is missing  
✅ **Private data protected:** Connection strings and SQL never appear in logs or artifacts

## Security Considerations

**Why encryption is critical:**
- Repository is PUBLIC
- GitHub Actions artifacts on public repos are downloadable by any signed-in GitHub user
- Unencrypted database dumps would leak student data, credentials, and system details
- GPG AES256 encryption ensures only authorized personnel with the passphrase can restore

**Threat model addressed:**
- ✅ Unauthorized artifact download: Encrypted backup is useless without passphrase
- ✅ Log exposure: Connection strings filtered, SQL never logged
- ✅ Accidental plaintext: Fail-closed if encryption missing
- ✅ Artifact expiration: 30-day retention balances recovery window vs exposure time

## Future Enhancements

Potential improvements for a production system:

- Rotate backups to external storage (S3, Google Cloud Storage) with separate encryption
- Implement automated restore testing to verify backup integrity
- Add backup size monitoring and alerts for unexpected growth
- Configure longer retention policies for monthly/yearly snapshots
- Implement incremental backups for large databases
- Use age encryption with committed public key instead of symmetric passphrase
