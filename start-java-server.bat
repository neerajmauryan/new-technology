@echo off
title ZELLO-TAC Java Walkie-Talkie Server
echo ========================================================
echo  Starting Zello-Tac Java Server (HTML5 + CSS3 + Java SE)
echo ========================================================
javac WalkieServer.java
if %errorlevel% neq 0 (
    echo Compilation failed.
    pause
    exit /b
)
java WalkieServer
pause
