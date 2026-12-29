@echo off
rem Runs on the Windows PC for scripts/release.ts, which sends the source and sets the IRONLOG_MOBILE_* environment.
rem Without the upload key the APK leaves here debug signed; the release script signs it on the Mac.
setlocal
set "JAVA_HOME=C:\Program Files\Java\jdk-17.0.1"
set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
set "PATH=C:\shear\node-v22.23.1-win-x64;%JAVA_HOME%\bin;%PATH%"
set "IRONLOG_MOBILE_API_URL="
set "IRONLOG_MOBILE_FIREBASE_HOST="
set "IRONLOG_GOOGLE_SERVICES_FILE="
set "EXPO_NO_DOTENV=1"
set "CI=1"
if not "%IRONLOG_MOBILE_BACKEND%"=="production" exit /b 2
if exist D:\shear\release rmdir /s /q D:\shear\release
if exist D:\shear\release exit /b 3
mkdir D:\shear\release || exit /b 4
cd /d D:\shear\release || exit /b 5
tar.exe -xf ..\release.tar || exit /b 6
rem Metro keeps its cache in TEMP and does not notice a new EXPO_PUBLIC_COMMIT, so each build gets an empty one.
mkdir D:\shear\release\tmp || exit /b 12
set "TEMP=D:\shear\release\tmp"
set "TMP=D:\shear\release\tmp"
cd mobile || exit /b 7
call npm.cmd ci --prefer-offline --no-audit --no-fund --no-progress || exit /b 8
call npx.cmd expo prebuild --platform android --clean --no-install || exit /b 9
cd android || exit /b 10
rem Every worker starts its own set of clang processes; with one per core the PC runs out of memory.
call gradlew.bat :app:assembleRelease -PreactNativeArchitectures=arm64-v8a,armeabi-v7a "-Dorg.gradle.jvmargs=-Xmx4g -XX:MaxMetaspaceSize=2g" --console=plain --max-workers=2 || exit /b 11
