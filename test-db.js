
const supabase = require("./database");

async function testDatabase() {
    console.log("Connecting to Supabase...");

    const { data, error } = await supabase
        .from("players")
        .select("id, name, team, price");

    if (error) {
        console.log("Database error:", error.message);
        return;
    }

    console.log("Connection successful!");
    console.table(data);
}

testDatabase();
