package com.magickite.anywhere

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels

class MainActivity : ComponentActivity() {
    private val vm: AppModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        Notifier.channels(this)
        Notifier.sync(this)
        setContent { AnywhereTheme { App(vm) } }
        if (savedInstanceState == null) handle(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    override fun onResume() {
        super.onResume()
        Notifier.appInFront = true
    }

    override fun onPause() {
        Notifier.appInFront = false
        super.onPause()
    }

    // Tapped a notification: open its chat.
    private fun handle(intent: Intent?) {
        val id = intent?.getStringExtra(Notifier.EXTRA_SESSION) ?: return
        vm.openFromNotification(id, intent.getStringExtra(Notifier.EXTRA_CWD), intent.getStringExtra(Notifier.EXTRA_TITLE))
        intent.removeExtra(Notifier.EXTRA_SESSION)
    }
}
