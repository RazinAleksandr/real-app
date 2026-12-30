# termlib is called back from native code by name.
-keep class org.connectbot.terminal.** { *; }
-dontwarn org.slf4j.**
-dontwarn javax.naming.**
