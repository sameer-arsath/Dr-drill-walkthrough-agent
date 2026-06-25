#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

// Parse argument --fail-rate
let failRate = 0.2;
const failRateIndex = process.argv.indexOf('--fail-rate');
if (failRateIndex !== -1 && process.argv[failRateIndex + 1]) {
    failRate = parseFloat(process.argv[failRateIndex + 1]);
}

console.log("[INFO] Running heartbeat transaction verification step...");

setTimeout(() => {
    console.log("[HEARTBEAT] Connecting to regional promoted master network cluster...");
    
    setTimeout(() => {
        // Read active state
        let dbStatus = "UNKNOWN";
        try {
            if (fs.existsSync("local_db_status.txt")) {
                dbStatus = fs.readFileSync("local_db_status.txt", "utf8").trim();
            } else if (fs.existsSync("../local_db_status.txt")) {
                dbStatus = fs.readFileSync("../local_db_status.txt", "utf8").trim();
            }
        } catch (err) {
            // Ignore
        }

        console.log(`[HEARTBEAT] Found current database status: "${dbStatus}"`);
        
        // Write simulation
        const testId = `hb-${Math.floor(Math.random() * 900000 + 100000)}`;
        const testPayload = {
            id: testId,
            timestamp: new Date().toISOString(),
            status: "WRITING_HEALTH_CHECK_OK"
        };
        
        console.log(`[HEARTBEAT] Attempting write for record ID: ${testId}...`);
        
        setTimeout(() => {
            const shouldFail = Math.random() < failRate;
            
            if (shouldFail) {
                console.error("[CRITICAL] Write operation failed: read-only database lock error or connection dropped!");
                console.error("[CRITICAL] Database replica state is not writable.");
                process.exit(1);
            } else {
                console.log(`[HEARTBEAT] Transaction committed successfully (ID: ${testId}).`);
                console.log(`[HEARTBEAT] Querying back record ID: ${testId}...`);
                console.log(`[HEARTBEAT] Match found! Verified record content: {"id": "${testId}", "status": "WRITING_HEALTH_CHECK_OK"}`);
                console.log("[STATUS] Database read-write verification: ✅ SUCCESSFUL");
                process.exit(0);
            }
        }, 800);
    }, 700);
}, 500);
