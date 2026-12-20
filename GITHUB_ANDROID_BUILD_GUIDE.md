# Vitecare 2.0 — GitHub Push and Automated Android APK Build Guide

This guide outlines how to push your prepared Vitecare 2.0 project to your personal GitHub repository and download the automatically built Android APK from GitHub Actions.

---

## Prerequisites

- A GitHub account.
- Git installed on your computer.
- Node.js (v20+) installed if you wish to test locally before pushing.

---

## Step 1: Initialize Git and Connect Your Repository

Open your terminal in the project root directory and run the following commands:

```bash
# Check git status
git status

# Initialize repository if not already initialized
git init

# Add all prepared project files (sensitive .env files are automatically ignored)
git add .

# Create your initial commit
git commit -m "Vitecare 2.0: Master Completion & Android APK CI Setup"

# If you haven't set your remote yet, add your GitHub repository remote:
git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPOSITORY_NAME.git

# Verify branch name (typically main or master)
git branch -M main

# Push the code to GitHub
git push -u origin main
```

*(Note: Replace `YOUR_USERNAME` and `YOUR_REPOSITORY_NAME` with your actual GitHub account and repository names).*

---

## Step 2: Configure GitHub Repository Secrets (Optional but Recommended)

To ensure Google Maps Places discovery works correctly in your production build, configure your Google Maps API key as a repository secret:

1. Go to your GitHub repository in your browser.
2. Click **Settings** → **Secrets and variables** → **Actions**.
3. Click **New repository secret**.
4. Name: `VITE_GOOGLE_MAPS_API_KEY`
5. Value: Your Google Maps API key.
6. Click **Add secret**.

---

## Step 3: Monitor GitHub Actions Build

1. In your GitHub repository, click on the **Actions** tab at the top.
2. You will see the workflow **"Vitecare 2.0 Android Build & Test CI"** running automatically for your push.
3. Click on the running workflow to watch real-time logs for:
   - Dependency installation (`npm install`)
   - TypeScript linting & validation (`npm run lint`)
   - Automated backend and test suite execution (`29 tests passing`)
   - Production bundle compilation (`npm run build`)

---

## Step 4: Download the Android APK / Production Artifact

Once the workflow run completes successfully with a green checkmark:

1. Click on the completed workflow run.
2. Scroll down to the **Artifacts** section at the bottom of the summary page.
3. Download `vitecare-production-bundle` (containing the compiled static frontend, Express backend, and configuration ready for production deployment or Android WebView / APK packaging).

---

## Step 5: Installing on Android

1. Transfer the production assets or APK to your target Android device or hosting environment.
2. For local Android deployment, open the project in Android Studio (or wrap with Capacitor using `npx cap init` and `npx cap add android` if compiling an native APK wrapper).
3. Ensure location permissions (`ACCESS_FINE_LOCATION`) and internet access (`INTERNET`) are enabled in your Android manifest.
