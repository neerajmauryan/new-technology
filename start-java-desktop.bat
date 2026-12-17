@echo off
title ZELLO-TAC Java Desktop App
echo ========================================================
echo  Starting Zello-Tac Native Java Desktop Walkie-Talkie
echo ========================================================
javac WalkieTalkieDesktop.java
if %errorlevel% neq 0 (
    echo Compilation failed.
    pause
    exit /b
)
start javaw WalkieTalkieDesktop
