
const supabase = require("./database");

async function testTrade() {
    const { data, error } = await supabase.rpc("trade_player", {
        p_player_id: 1,
        p_shares: 1,
        p_action: "buy"
    });

    if (error) {
        console.log("Trade failed:", error.message);
    } else {
        console.log(data);
    }

    const { data: user, error: userError } = await supabase
        .from("users")
        .select("balance")
        .eq("id", 1)
        .single();

    if (userError) {
        console.log("Balance read failed:", userError.message);
    } else {
        console.log("New balance:", user.balance);
    }
}

testTrade();
