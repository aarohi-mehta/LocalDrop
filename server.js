const express = require('express');
const { WebSocketServer } = require('ws');
const path = require('path');

const app = express();
const PORT = 3000;

// Serve our HTML and JS frontend files automatically
app.use(express.static(path.join(__dirname)));

const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 LocalDrop running locally at http://localhost:${PORT}`);
});

// Attach a WebSocket server to our web server
const wss = new WebSocketServer({ server });

// Keep track of connected clients grouped by their IP addresses
const rooms = {}; 

wss.on('connection', (ws, req) => {
    const clientId = Math.random().toString(36).substring(2, 9);
    
    ws.id = clientId;
    // Determine the client's IP address
    const ip = req.socket.remoteAddress;
    // Convert IPv6 loopbacks or extract the first 3 octets of an IPv4 address (e.g., "172.20.10")
let roomKey = ip;
if (ip.includes('.')) {
    roomKey = ip.split('.').slice(0, 3).join('.');
}
    
    //ws.ip = ip;

    if (!rooms[roomKey]) rooms[roomKey] = [];
    rooms[roomKey].push(ws);

    console.log(`🟢 Client joined room. ID: ${clientId} | Network IP: ${ip}`);

    // Notify everyone in the same room that a new peer arrived
    broadcastPeerList(roomKey);

    // Handle incoming coordination messages from clients
    ws.on('message', (message) => {
        try{
        const data = JSON.parse(message);
        
        // Route messages (offers, answers, ice candidates) to the specific target peer
        if (data.target) {
            const targetClient = rooms[roomKey]?.find(client => client.id === data.target);
            if (targetClient && targetClient.readyState === ws.OPEN) {
                targetClient.send(JSON.stringify({ ...data, sender: ws.id }));
            }
        }
    } catch (error){
        console.error("Error parsing message:", error);
    }

    });

    // Handle client disconnects
    ws.on('close', () => {
        if(rooms[roomKey]){rooms[roomKey] = rooms[roomKey].filter(client => client.id !== ws.id);
        if (rooms[roomKey].length === 0) delete rooms[roomKey];
        }
        broadcastPeerList(roomKey);
        console.log(`❌ Client disconnected: ${clientId}`);
        
    });
});

// Helper function to send the updated list of active peers to everyone in a room
function broadcastPeerList(roomKey) {
    if (!rooms[roomKey]) return;
    const peerIds = rooms[roomKey].map(client => client.id);
    
    rooms[roomKey].forEach(client => {
        if(client.readyState === client.OPEN){
            client.send(JSON.stringify({
            type: 'peer-list',
            peers: peerIds.filter(id => id !== client.id) // Send everyone except themselves
        }));
    }
    });
}